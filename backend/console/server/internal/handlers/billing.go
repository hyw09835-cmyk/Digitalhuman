package handlers

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/cyber-xiaoya/live-console/backend/internal/middleware"
	"github.com/cyber-xiaoya/live-console/backend/internal/models"
	"github.com/cyber-xiaoya/live-console/backend/internal/proxy"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// BillingHandler 按直播秒数扣平台积分；供应商密钥只在服务端 config，用户买套餐即可用。
type BillingHandler struct {
	DB       *gorm.DB
	Bridge   *proxy.Bridge
	MinStart int64
	Rate     int64

	mu       sync.Mutex
	sessions map[uint]*liveSession
}

type liveSession struct {
	LiveID    string
	StartedAt time.Time
	Settled   bool
	SettleKey string
}

func NewBillingHandler(db *gorm.DB, bridge *proxy.Bridge) *BillingHandler {
	return &BillingHandler{
		DB:       db,
		Bridge:   bridge,
		MinStart: 60,
		Rate:     1,
		sessions: map[uint]*liveSession{},
	}
}

// LiveStart 校验积分后转发开播。
func (h *BillingHandler) LiveStart(c *gin.Context) {
	uid := c.GetUint(middleware.CtxUserID)
	var u models.User
	if err := h.DB.Select("id", "balance").First(&u, uid).Error; err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "用户不存在"})
		return
	}
	if u.Balance < h.MinStart {
		c.JSON(http.StatusPaymentRequired, gin.H{
			"error":    "积分不足，请先购买套餐",
			"balance":  u.Balance,
			"need":     h.MinStart,
			"hint":     fmt.Sprintf("直播按秒扣积分，开播至少需要 %d 积分", h.MinStart),
			"buy_url":  "/dashboard",
			"packages": true,
		})
		return
	}

	status, header, body, err := h.Bridge.RoundTrip(c)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "直播桥未连接", "detail": err.Error()})
		return
	}
	if status < 400 {
		var res map[string]any
		_ = json.Unmarshal(body, &res)
		liveID, _ := res["live_id"].(string)
		h.mu.Lock()
		h.sessions[uid] = &liveSession{
			LiveID:    liveID,
			StartedAt: time.Now(),
			SettleKey: fmt.Sprintf("live-%d-%d", uid, time.Now().UnixNano()),
		}
		h.mu.Unlock()
		if res == nil {
			res = map[string]any{}
		}
		res["wallet"] = gin.H{"balance": u.Balance, "rate": h.Rate, "unit": "秒"}
		body, _ = json.Marshal(res)
		header = cloneJSONHeader(header)
	}
	proxy.WriteResponse(c, status, header, body)
}

// LiveStop 转发挂断并结算本场积分。
func (h *BillingHandler) LiveStop(c *gin.Context) {
	uid := c.GetUint(middleware.CtxUserID)
	status, header, body, err := h.Bridge.RoundTrip(c)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "直播桥未连接", "detail": err.Error()})
		return
	}
	if status < 400 {
		var res map[string]any
		_ = json.Unmarshal(body, &res)
		ended, _ := res["ended"].(map[string]any)
		bal, spent, _ := h.settle(uid, ended)
		if res == nil {
			res = map[string]any{}
		}
		res["wallet"] = gin.H{"spent": spent, "balance": bal}
		body, _ = json.Marshal(res)
		header = cloneJSONHeader(header)
	}
	proxy.WriteResponse(c, status, header, body)
}

// LiveStatus 转发状态；场次结束补结算；积分耗尽时强制挂断。
func (h *BillingHandler) LiveStatus(c *gin.Context) {
	uid := c.GetUint(middleware.CtxUserID)
	status, header, body, err := h.Bridge.RoundTrip(c)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "直播桥未连接", "detail": err.Error()})
		return
	}
	if status >= 400 {
		proxy.WriteResponse(c, status, header, body)
		return
	}

	var st map[string]any
	if err := json.Unmarshal(body, &st); err != nil {
		proxy.WriteResponse(c, status, header, body)
		return
	}

	active, _ := st["active"].(bool)
	ended, _ := st["ended"].(map[string]any)

	h.mu.Lock()
	sess := h.sessions[uid]
	h.mu.Unlock()

	var wallet gin.H
	switch {
	case !active && ended != nil && sess != nil && !sess.Settled:
		bal, spent, _ := h.settle(uid, ended)
		wallet = gin.H{"spent": spent, "balance": bal}
	case active && sess != nil:
		elapsed := int64(time.Since(sess.StartedAt).Seconds())
		bal := h.balanceOf(uid)
		wallet = gin.H{
			"balance":        bal,
			"elapsed":        elapsed,
			"estimate_spent": elapsed * h.Rate,
		}
		if bal > 0 && elapsed*h.Rate >= bal {
			_ = h.postBridge("/api/live/stop", map[string]any{})
			ended2 := h.getBridgeEnded()
			newBal, spent, _ := h.settle(uid, ended2)
			wallet = gin.H{"spent": spent, "balance": newBal, "stopped": "credit_exhausted"}
			st["active"] = false
			if ended2 != nil {
				st["ended"] = ended2
			}
			st["error"] = "积分不足，本场已自动结束"
		}
	}

	if wallet != nil {
		st["wallet"] = wallet
		body, _ = json.Marshal(st)
		header = cloneJSONHeader(header)
	}
	proxy.WriteResponse(c, status, header, body)
}

func (h *BillingHandler) settle(uid uint, ended map[string]any) (balance int64, spent int64, err error) {
	h.mu.Lock()
	sess := h.sessions[uid]
	if sess == nil {
		h.mu.Unlock()
		return h.balanceOf(uid), 0, nil
	}
	if sess.Settled {
		bal := h.balanceOf(uid)
		h.mu.Unlock()
		return bal, 0, nil
	}
	key := sess.SettleKey
	charge := h.chargeAmount(sess, ended)
	sess.Settled = true
	h.mu.Unlock()

	if charge <= 0 {
		return h.balanceOf(uid), 0, nil
	}

	var newBal int64
	err = h.DB.Transaction(func(tx *gorm.DB) error {
		var u models.User
		if e := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&u, uid).Error; e != nil {
			return e
		}
		var n int64
		if e := tx.Model(&models.LedgerEntry{}).
			Where("user_id = ? AND order_no = ?", uid, key).Count(&n).Error; e != nil {
			return e
		}
		if n > 0 {
			newBal = u.Balance
			spent = 0
			return nil
		}
		if charge > u.Balance {
			charge = u.Balance
		}
		u.Balance -= charge
		if e := tx.Model(&u).Update("balance", u.Balance).Error; e != nil {
			return e
		}
		remark := "直播消耗"
		if ended != nil {
			if r, ok := ended["reason"].(string); ok && r != "" {
				remark = "直播消耗 · " + r
			}
		}
		if e := tx.Create(&models.LedgerEntry{
			UserID:  uid,
			Kind:    "spend",
			Amount:  -charge,
			Balance: u.Balance,
			Remark:  remark,
			OrderNo: key,
		}).Error; e != nil {
			return e
		}
		newBal = u.Balance
		spent = charge
		return nil
	})
	if err != nil {
		h.mu.Lock()
		if s := h.sessions[uid]; s != nil && s.SettleKey == key {
			s.Settled = false
		}
		h.mu.Unlock()
		return h.balanceOf(uid), 0, err
	}
	return newBal, spent, nil
}

func (h *BillingHandler) chargeAmount(sess *liveSession, ended map[string]any) int64 {
	if ended != nil {
		if v, ok := asInt64(ended["credits_cost"]); ok && v > 0 {
			return v * h.Rate
		}
		if v, ok := asInt64(ended["billed_seconds"]); ok && v > 0 {
			return v * h.Rate
		}
	}
	if sess != nil {
		sec := int64(time.Since(sess.StartedAt).Seconds())
		if sec < 1 {
			sec = 1
		}
		return sec * h.Rate
	}
	return 0
}

func (h *BillingHandler) balanceOf(uid uint) int64 {
	var u models.User
	if err := h.DB.Select("balance").First(&u, uid).Error; err != nil {
		return 0
	}
	return u.Balance
}

func (h *BillingHandler) postBridge(path string, payload any) error {
	raw, _ := json.Marshal(payload)
	req, err := http.NewRequest(http.MethodPost, strings.TrimRight(h.Bridge.Target.String(), "/")+path, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := h.Bridge.Client().Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, resp.Body)
	return nil
}

func (h *BillingHandler) getBridgeEnded() map[string]any {
	req, err := http.NewRequest(http.MethodGet, strings.TrimRight(h.Bridge.Target.String(), "/")+"/api/live/status?since=-1", nil)
	if err != nil {
		return nil
	}
	resp, err := h.Bridge.Client().Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	var st map[string]any
	if json.NewDecoder(resp.Body).Decode(&st) != nil {
		return nil
	}
	ended, _ := st["ended"].(map[string]any)
	return ended
}

func cloneJSONHeader(h http.Header) http.Header {
	out := make(http.Header)
	for k, vs := range h {
		if strings.EqualFold(k, "Content-Length") || strings.EqualFold(k, "Content-Encoding") {
			continue
		}
		for _, v := range vs {
			out.Add(k, v)
		}
	}
	out.Set("Content-Type", "application/json; charset=utf-8")
	return out
}

func asInt64(v any) (int64, bool) {
	switch x := v.(type) {
	case float64:
		return int64(x), true
	case int64:
		return x, true
	case int:
		return int64(x), true
	case json.Number:
		n, err := x.Int64()
		return n, err == nil
	default:
		return 0, false
	}
}

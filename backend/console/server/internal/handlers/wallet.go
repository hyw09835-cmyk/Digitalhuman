package handlers

import (
	"fmt"
	"net/http"
	"time"

	"github.com/cyber-xiaoya/live-console/backend/internal/middleware"
	"github.com/cyber-xiaoya/live-console/backend/internal/models"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type WalletHandler struct {
	DB *gorm.DB
}

type createRechargeReq struct {
	Amount int64 `json:"amount"` // 充值积分数
}

type mockPayReq struct {
	OrderNo string `json:"order_no"`
}

// 积分套餐：积分数 → 模拟应付（分）。约 1 积分/秒直播；演示价 1 积分≈1 分。
var packages = []struct {
	Credits  int64
	PayCents int64
	Label    string
}{
	{100, 100, "体验包 · 约 1.5 分钟"},
	{500, 480, "基础包 · 约 8 分钟"},
	{1000, 900, "标准包 · 约 16 分钟"},
	{5000, 4200, "专业包 · 约 80 分钟"},
}

func (h *WalletHandler) Packages(c *gin.Context) {
	out := make([]gin.H, 0, len(packages))
	for _, p := range packages {
		out = append(out, gin.H{
			"credits":   p.Credits,
			"pay_cents": p.PayCents,
			"pay_yuan":  float64(p.PayCents) / 100,
			"label":     p.Label,
		})
	}
	c.JSON(http.StatusOK, gin.H{"packages": out})
}

func (h *WalletHandler) Balance(c *gin.Context) {
	uid := c.GetUint(middleware.CtxUserID)
	var u models.User
	if err := h.DB.Select("id", "balance").First(&u, uid).Error; err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "用户不存在"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"balance": u.Balance})
}

func (h *WalletHandler) Ledger(c *gin.Context) {
	uid := c.GetUint(middleware.CtxUserID)
	var rows []models.LedgerEntry
	if err := h.DB.Where("user_id = ?", uid).Order("id desc").Limit(50).Find(&rows).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "读取流水失败"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": rows})
}

func (h *WalletHandler) CreateRecharge(c *gin.Context) {
	uid := c.GetUint(middleware.CtxUserID)
	var req createRechargeReq
	if err := c.ShouldBindJSON(&req); err != nil || req.Amount <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "请选择有效充值额度"})
		return
	}
	payCents := req.Amount // 默认 1:1
	label := "自定义"
	for _, p := range packages {
		if p.Credits == req.Amount {
			payCents = p.PayCents
			label = p.Label
			break
		}
	}
	if req.Amount > 100000 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "单笔充值过大"})
		return
	}
	orderNo := fmt.Sprintf("R%d%06d", time.Now().Unix(), uid)
	order := models.RechargeOrder{
		OrderNo:  orderNo,
		UserID:   uid,
		Amount:   req.Amount,
		PayCents: payCents,
		Status:   "pending",
	}
	if err := h.DB.Create(&order).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "创建订单失败"})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"order": gin.H{
			"order_no":  order.OrderNo,
			"amount":    order.Amount,
			"pay_cents": order.PayCents,
			"pay_yuan":  float64(order.PayCents) / 100,
			"status":    order.Status,
			"label":     label,
			"mock":      true,
			"hint":      "演示环境：调用「模拟支付」即可到账，无需真实付款",
		},
	})
}

func (h *WalletHandler) MockPay(c *gin.Context) {
	uid := c.GetUint(middleware.CtxUserID)
	var req mockPayReq
	if err := c.ShouldBindJSON(&req); err != nil || req.OrderNo == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "缺少订单号"})
		return
	}
	var newBal int64
	err := h.DB.Transaction(func(tx *gorm.DB) error {
		var order models.RechargeOrder
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("order_no = ? AND user_id = ?", req.OrderNo, uid).
			First(&order).Error; err != nil {
			return err
		}
		if order.Status == "paid" {
			var u models.User
			_ = tx.First(&u, uid).Error
			newBal = u.Balance
			return nil
		}
		if order.Status != "pending" {
			return fmt.Errorf("订单状态不可支付")
		}
		var u models.User
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&u, uid).Error; err != nil {
			return err
		}
		u.Balance += order.Amount
		if err := tx.Model(&u).Update("balance", u.Balance).Error; err != nil {
			return err
		}
		now := time.Now()
		if err := tx.Model(&order).Updates(map[string]any{
			"status":  "paid",
			"paid_at": now,
		}).Error; err != nil {
			return err
		}
		if err := tx.Create(&models.LedgerEntry{
			UserID:  uid,
			Kind:    "recharge",
			Amount:  order.Amount,
			Balance: u.Balance,
			Remark:  "模拟充值到账",
			OrderNo: order.OrderNo,
		}).Error; err != nil {
			return err
		}
		newBal = u.Balance
		return nil
	})
	if err != nil {
		if err == gorm.ErrRecordNotFound {
			c.JSON(http.StatusNotFound, gin.H{"error": "订单不存在"})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"ok":      true,
		"balance": newBal,
		"message": "模拟支付成功，积分已到账",
	})
}

func (h *WalletHandler) Orders(c *gin.Context) {
	uid := c.GetUint(middleware.CtxUserID)
	var rows []models.RechargeOrder
	if err := h.DB.Where("user_id = ?", uid).Order("id desc").Limit(30).Find(&rows).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "读取订单失败"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": rows})
}

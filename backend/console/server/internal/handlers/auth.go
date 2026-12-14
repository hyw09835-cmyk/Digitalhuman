package handlers

import (
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/cyber-xiaoya/live-console/backend/internal/auth"
	"github.com/cyber-xiaoya/live-console/backend/internal/middleware"
	"github.com/cyber-xiaoya/live-console/backend/internal/models"
	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

type AuthHandler struct {
	DB     *gorm.DB
	Secret string
	TTL    time.Duration
}

type registerReq struct {
	Username    string `json:"username"`
	Password    string `json:"password"`
	DisplayName string `json:"display_name"`
}

type loginReq struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

func (h *AuthHandler) Register(c *gin.Context) {
	var req registerReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "参数无效"})
		return
	}
	user := strings.TrimSpace(req.Username)
	pass := req.Password
	if utf8.RuneCountInString(user) < 3 || utf8.RuneCountInString(user) > 32 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "用户名长度需 3–32 字"})
		return
	}
	if len(pass) < 6 || len(pass) > 64 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "密码长度需 6–64 位"})
		return
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(pass), bcrypt.DefaultCost)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "注册失败"})
		return
	}
	name := strings.TrimSpace(req.DisplayName)
	if name == "" {
		name = user
	}
	u := models.User{
		Username:     user,
		PasswordHash: string(hash),
		DisplayName:  name,
		Balance:      100, // 新用户赠送
	}
	if err := h.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&u).Error; err != nil {
			return err
		}
		return tx.Create(&models.LedgerEntry{
			UserID:  u.ID,
			Kind:    "bonus",
			Amount:  100,
			Balance: 100,
			Remark:  "注册赠送",
		}).Error
	}); err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			c.JSON(http.StatusConflict, gin.H{"error": "用户名已存在"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "注册失败"})
		return
	}
	token, err := auth.Issue(h.Secret, u.ID, u.Username, h.TTL)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "签发令牌失败"})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"token": token,
		"user":  publicUser(u),
	})
}

func (h *AuthHandler) Login(c *gin.Context) {
	var req loginReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "参数无效"})
		return
	}
	var u models.User
	if err := h.DB.Where("username = ?", strings.TrimSpace(req.Username)).First(&u).Error; err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "用户名或密码错误"})
		return
	}
	if bcrypt.CompareHashAndPassword([]byte(u.PasswordHash), []byte(req.Password)) != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "用户名或密码错误"})
		return
	}
	token, err := auth.Issue(h.Secret, u.ID, u.Username, h.TTL)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "签发令牌失败"})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"token": token,
		"user":  publicUser(u),
	})
}

func (h *AuthHandler) Me(c *gin.Context) {
	uid := c.GetUint(middleware.CtxUserID)
	var u models.User
	if err := h.DB.First(&u, uid).Error; err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "用户不存在"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"user": publicUser(u)})
}

func publicUser(u models.User) gin.H {
	return gin.H{
		"id":           u.ID,
		"username":     u.Username,
		"display_name": u.DisplayName,
		"balance":      u.Balance,
		"created_at":   u.CreatedAt,
	}
}

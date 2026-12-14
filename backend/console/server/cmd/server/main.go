package main

import (
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/cyber-xiaoya/live-console/backend/internal/config"
	"github.com/cyber-xiaoya/live-console/backend/internal/db"
	"github.com/cyber-xiaoya/live-console/backend/internal/handlers"
	"github.com/cyber-xiaoya/live-console/backend/internal/middleware"
	"github.com/cyber-xiaoya/live-console/backend/internal/proxy"
	"github.com/gin-gonic/gin"
)

func main() {
	cfg := config.Load()
	gdb, err := db.Open(cfg.DSN)
	if err != nil {
		log.Fatalf("db open: %v", err)
	}

	authH := &handlers.AuthHandler{DB: gdb, Secret: cfg.JWTSecret, TTL: 7 * 24 * time.Hour}
	walletH := &handlers.WalletHandler{DB: gdb}

	bridge, err := proxy.NewBridge(cfg.BridgeURL)
	if err != nil {
		log.Fatalf("bridge proxy: %v", err)
	}
	bridgeH := bridge.Handler()
	billingH := handlers.NewBillingHandler(gdb, bridge)

	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.Recovery(), gin.Logger(), middleware.CORS(cfg.CORSOrigin))

	r.GET("/api/health", func(c *gin.Context) {
		bridgeOK := false
		client := &http.Client{Timeout: 2 * time.Second}
		if resp, err := client.Get(strings.TrimRight(cfg.BridgeURL, "/") + "/stage"); err == nil {
			_, _ = io.Copy(io.Discard, resp.Body)
			_ = resp.Body.Close()
			bridgeOK = resp.StatusCode > 0 && resp.StatusCode < 500
		}
		c.JSON(http.StatusOK, gin.H{
			"ok":         true,
			"service":    "xiaoyu-console",
			"stage_url":  cfg.StageURL,
			"bridge_url": cfg.BridgeURL,
			"bridge_ok":  bridgeOK,
			"billing": gin.H{
				"model":     "credits_package",
				"rate":      billingH.Rate,
				"min_start": billingH.MinStart,
				"unit":      "秒",
				"hint":      "用户购买套餐获得积分；供应商 API Key 仅保存在服务端",
			},
		})
	})

	api := r.Group("/api")
	{
		api.POST("/auth/register", authH.Register)
		api.POST("/auth/login", authH.Login)
		api.GET("/wallet/packages", walletH.Packages)

		authed := api.Group("")
		authed.Use(middleware.JWT(cfg.JWTSecret))
		{
			authed.GET("/auth/me", authH.Me)
			authed.GET("/wallet/balance", walletH.Balance)
			authed.GET("/wallet/ledger", walletH.Ledger)
			authed.GET("/wallet/orders", walletH.Orders)
			authed.POST("/wallet/recharge", walletH.CreateRecharge)
			authed.POST("/wallet/mock-pay", walletH.MockPay)

			// 计费门控的直播会话（必须经控制台，才能扣平台积分）
			authed.POST("/live/start", billingH.LiveStart)
			authed.POST("/live/stop", billingH.LiveStop)
			authed.GET("/live/status", billingH.LiveStatus)
		}
	}

	front := resolveFrontendDir()
	if front != "" {
		r.Static("/assets", filepath.Join(front, "assets"))
		r.GET("/", func(c *gin.Context) {
			c.File(filepath.Join(front, "index.html"))
		})
		r.GET("/dashboard", func(c *gin.Context) {
			c.File(filepath.Join(front, "dashboard.html"))
		})
		r.GET("/login", func(c *gin.Context) {
			c.Redirect(http.StatusFound, "/")
		})
	}

	r.Any("/stage", bridgeH)
	r.Any("/stage/*path", bridgeH)

	r.NoRoute(func(c *gin.Context) {
		path := c.Request.URL.Path
		if path == "/stage" || strings.HasPrefix(path, "/stage/") || proxy.ShouldProxyAPI(path) {
			bridgeH(c)
			return
		}
		c.JSON(http.StatusNotFound, gin.H{"error": "接口不存在"})
	})

	log.Printf("console listening on %s · frontend=%s · stage=%s · bridge=%s · billing=credits",
		cfg.Addr, front, cfg.StageURL, cfg.BridgeURL)
	if err := r.Run(cfg.Addr); err != nil {
		log.Fatal(err)
	}
}

func resolveFrontendDir() string {
	candidates := []string{
		os.Getenv("CONSOLE_FRONTEND"),
		filepath.Join("..", "frontend"),
		filepath.Join("..", "..", "frontend"),
		"frontend",
	}
	for _, p := range candidates {
		if p == "" {
			continue
		}
		abs, err := filepath.Abs(p)
		if err != nil {
			continue
		}
		if st, err := os.Stat(filepath.Join(abs, "index.html")); err == nil && !st.IsDir() {
			return abs
		}
	}
	log.Println("[warn] frontend dir not found; API-only mode")
	return ""
}

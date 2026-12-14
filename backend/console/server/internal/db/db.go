package db

import (
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"

	"github.com/cyber-xiaoya/live-console/backend/internal/models"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func Open(dsn string) (*gorm.DB, error) {
	dialector, err := pickDialector(dsn)
	if err != nil {
		return nil, err
	}
	gdb, err := gorm.Open(dialector, &gorm.Config{
		Logger: logger.Default.LogMode(logger.Warn),
	})
	if err != nil {
		return nil, err
	}
	if err := gdb.AutoMigrate(&models.User{}, &models.LedgerEntry{}, &models.RechargeOrder{}); err != nil {
		return nil, err
	}
	if err := seedAdmin(gdb); err != nil {
		return nil, err
	}
	return gdb, nil
}

func pickDialector(dsn string) (gorm.Dialector, error) {
	switch {
	case strings.HasPrefix(dsn, "postgres://"), strings.HasPrefix(dsn, "postgresql://"):
		return postgres.Open(dsn), nil
	case strings.HasPrefix(dsn, "mysql://") || strings.Contains(dsn, "@tcp("):
		clean := strings.TrimPrefix(dsn, "mysql://")
		return mysql.Open(clean), nil
	default:
		// sqlite file:… or plain path
		path := dsn
		if strings.HasPrefix(dsn, "file:") {
			path = strings.TrimPrefix(dsn, "file:")
			if i := strings.Index(path, "?"); i >= 0 {
				path = path[:i]
			}
		}
		if dir := filepath.Dir(path); dir != "." && dir != "" {
			if err := os.MkdirAll(dir, 0o755); err != nil {
				return nil, fmt.Errorf("mkdir sqlite dir: %w", err)
			}
		}
		return sqlite.Open(dsn), nil
	}
}

func seedAdmin(gdb *gorm.DB) error {
	var n int64
	if err := gdb.Model(&models.User{}).Count(&n).Error; err != nil {
		return err
	}
	if n > 0 {
		return nil
	}
	hash, err := bcrypt.GenerateFromPassword([]byte("admin123"), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	u := models.User{
		Username:     "admin",
		PasswordHash: string(hash),
		DisplayName:  "管理员",
		Balance:      1000,
	}
	if err := gdb.Create(&u).Error; err != nil {
		return err
	}
	entry := models.LedgerEntry{
		UserID:  u.ID,
		Kind:    "bonus",
		Amount:  1000,
		Balance: 1000,
		Remark:  "初始赠送",
	}
	if err := gdb.Create(&entry).Error; err != nil {
		return err
	}
	log.Println("[db] seeded default user admin / admin123 · balance=1000")
	return nil
}

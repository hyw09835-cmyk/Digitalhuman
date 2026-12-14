package models

import "time"

type User struct {
	ID           uint      `gorm:"primaryKey" json:"id"`
	Username     string    `gorm:"size:64;uniqueIndex;not null" json:"username"`
	PasswordHash string    `gorm:"size:255;not null" json:"-"`
	DisplayName  string    `gorm:"size:64" json:"display_name"`
	Balance      int64     `gorm:"not null;default:0" json:"balance"` // 账户积分（平台侧）
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

type LedgerEntry struct {
	ID        uint      `gorm:"primaryKey" json:"id"`
	UserID    uint      `gorm:"index;not null" json:"user_id"`
	Kind      string    `gorm:"size:32;not null" json:"kind"` // recharge | spend | adjust | bonus
	Amount    int64     `gorm:"not null" json:"amount"`       // 正数入账，负数扣减
	Balance   int64     `gorm:"not null" json:"balance"`      // 变更后余额
	Remark    string    `gorm:"size:255" json:"remark"`
	OrderNo   string    `gorm:"size:64;index" json:"order_no,omitempty"`
	CreatedAt time.Time `json:"created_at"`
}

type RechargeOrder struct {
	ID        uint       `gorm:"primaryKey" json:"id"`
	OrderNo   string     `gorm:"size:64;uniqueIndex;not null" json:"order_no"`
	UserID    uint       `gorm:"index;not null" json:"user_id"`
	Amount    int64      `gorm:"not null" json:"amount"` // 充值积分数
	PayCents  int64      `gorm:"not null" json:"pay_cents"` // 模拟应付金额（分）
	Status    string     `gorm:"size:16;not null;default:pending" json:"status"` // pending | paid | cancelled
	CreatedAt time.Time  `json:"created_at"`
	PaidAt    *time.Time `json:"paid_at,omitempty"`
}

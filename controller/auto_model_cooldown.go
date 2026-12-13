package controller

import (
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

// timeNow 便于测试注入;生产路径就是 time.Now。
var timeNow = time.Now

// GetAutoModelCooldowns 列出 auto 当前仍在冷却的组合。
//
// 抖动冷却阶梯是自我强化的(起步时长起步、翻倍、封顶可配),而唯一的自动清除
// 条件是"一次 20 秒内的快速成功"——冷却中的组合不会被路由,所以它只能等窗口
// 自然到期。这个只读接口让管理员能看到 auto 挡住了谁、什么原因、还要多久。
func GetAutoModelCooldowns(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    service.ListAutoModelCooldowns(timeNow()),
	})
}

// DeleteAutoModelCooldown 手工解除一条冷却(管理员操作)。
// 只删指定的 (分组, 模型, 渠道);参数不全一律拒绝,避免误删整片冷却。
func DeleteAutoModelCooldown(c *gin.Context) {
	group := strings.TrimSpace(c.Query("group"))
	modelName := strings.TrimSpace(c.Query("model"))
	channelID, err := strconv.Atoi(strings.TrimSpace(c.Query("channel_id")))
	if err != nil || channelID <= 0 {
		c.JSON(http.StatusOK, gin.H{
			"success": false,
			"message": "无效的 channel_id",
		})
		return
	}
	if group == "" || modelName == "" {
		c.JSON(http.StatusOK, gin.H{
			"success": false,
			"message": "group 与 model 都必须给出",
		})
		return
	}
	if err := service.DeleteAutoModelCooldown(group, modelName, channelID); err != nil {
		c.JSON(http.StatusOK, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
}

type autoModelChannelOption struct {
	ID     int      `json:"id"`
	Name   string   `json:"name"`
	Status int      `json:"status"`
	Models []string `json:"models"`
}

// GetAutoModelChannelOptions 返回渠道及其模型列表，供面板选择「渠道下模型白名单」。
func GetAutoModelChannelOptions(c *gin.Context) {
	if model.DB == nil {
		c.JSON(http.StatusOK, gin.H{
			"success": true,
			"message": "",
			"data":    []autoModelChannelOption{},
		})
		return
	}
	var rows []struct {
		ID     int    `gorm:"column:id"`
		Name   string `gorm:"column:name"`
		Status int    `gorm:"column:status"`
		Models string `gorm:"column:models"`
	}
	if err := model.DB.Model(&model.Channel{}).
		Select("id, name, status, models").
		Order("id asc").
		Find(&rows).Error; err != nil {
		c.JSON(http.StatusOK, gin.H{
			"success": false,
			"message": "加载渠道模型列表失败: " + err.Error(),
		})
		return
	}
	options := make([]autoModelChannelOption, 0, len(rows))
	for _, row := range rows {
		seen := make(map[string]bool)
		models := make([]string, 0)
		for _, m := range strings.Split(row.Models, ",") {
			m = strings.TrimSpace(m)
			if m == "" || seen[m] || strings.EqualFold(m, "auto") {
				continue
			}
			seen[m] = true
			models = append(models, m)
		}
		sort.Strings(models)
		options = append(options, autoModelChannelOption{
			ID:     row.ID,
			Name:   row.Name,
			Status: row.Status,
			Models: models,
		})
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    options,
	})
}
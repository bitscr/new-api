package common

import (
	"math"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestQuotaFromFloatSaturates(t *testing.T) {
	assert.Equal(t, 0, QuotaFromFloat(math.NaN()))
	assert.Equal(t, math.MaxInt32, QuotaFromFloat(math.Inf(1)))
	assert.Equal(t, math.MinInt32, QuotaFromFloat(math.Inf(-1)))
	assert.Equal(t, math.MaxInt32, QuotaFromFloat(1e30))
	assert.Equal(t, math.MinInt32, QuotaFromFloat(-1e30))
	assert.Equal(t, 12345, QuotaFromFloat(12345.9))
	assert.Equal(t, -42, QuotaFromFloat(-42.1))
}

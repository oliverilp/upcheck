package memstore_test

import (
	"testing"

	"github.com/oliverilp/upcheck/app/internal/store"
	"github.com/oliverilp/upcheck/app/internal/store/memstore"
	"github.com/oliverilp/upcheck/app/internal/store/storetest"
)

func TestMemstore(t *testing.T) {
	storetest.Run(t, func(*testing.T) store.Store { return memstore.New() })
}

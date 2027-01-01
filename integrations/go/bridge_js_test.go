//go:build js && wasm

package opengame

import (
	"sync"
	"syscall/js"
	"testing"
)

// The consuming test host runs js/wasm, but this fixture owns no bridge.
// Lifecycle cleanup itself is tested against the JS helper in dotnet/tests.
func fakeHost(t *testing.T) (*js.Value, *[]string, *sync.Mutex) {
	t.Helper()
	global := js.Global()
	savedWindow, savedGame, savedConnect := global.Get("window"), global.Get("OpenGame"), global.Get("OpenGameNativeConnect")
	object := global.Get("Object")
	global.Set("window", object.New())
	game := object.New()
	game.Set("bridge", object.New())
	global.Set("OpenGame", game)
	var callback js.Value
	calls := []string{}
	mu := &sync.Mutex{}
	binding := object.New()
	closeBinding := js.FuncOf(func(_ js.Value, _ []js.Value) any {
		mu.Lock()
		calls = append(calls, "close")
		mu.Unlock()
		return nil
	})
	binding.Set("close", closeBinding)
	connect := js.FuncOf(func(_ js.Value, args []js.Value) any {
		callback = args[0]
		return binding
	})
	global.Set("OpenGameNativeConnect", connect)
	t.Cleanup(func() {
		global.Set("window", savedWindow)
		global.Set("OpenGame", savedGame)
		global.Set("OpenGameNativeConnect", savedConnect)
		connect.Release()
		closeBinding.Release()
	})
	return &callback, &calls, mu
}

func TestNewRejectsNonBrowserEvenWithBridge(t *testing.T) {
	fakeHost(t)
	js.Global().Set("window", js.Undefined())
	if _, err := New(); err != ErrUnavailable {
		t.Fatalf("New error = %v", err)
	}
}

func TestCloseCompletesDeliveryShutdownAndDiscardsUnreadResult(t *testing.T) {
	callback, calls, mu := fakeHost(t)
	b, err := New()
	if err != nil {
		t.Fatal(err)
	}
	callback.Invoke("result", 1, "init", `{"ok":true}`)
	b.Close()
	select {
	case _, ok := <-b.Messages():
		if ok {
			t.Fatal("received unread result after Close returned")
		}
	default:
		t.Fatal("Close returned before its delivery loop closed the channel")
	}
	b.Close()
	mu.Lock()
	defer mu.Unlock()
	if len(*calls) != 1 || (*calls)[0] != "close" {
		t.Fatalf("calls = %v", *calls)
	}
}

func TestMessagesArriveInCallbackOrder(t *testing.T) {
	callback, calls, mu := fakeHost(t)
	b, err := New()
	if err != nil {
		t.Fatal(err)
	}
	callback.Invoke("event", 0, "pause", "true")
	callback.Invoke("result", 2, "init", `{"ok":true}`)
	first, second := <-b.Messages(), <-b.Messages()
	if first.Name != "pause" || second.ID != 2 || second.JSON != `{"ok":true}` {
		t.Fatalf("messages = %v, %v", first, second)
	}
	b.Close()
	mu.Lock()
	defer mu.Unlock()
	if len(*calls) != 1 || (*calls)[0] != "close" {
		t.Fatalf("calls = %v", *calls)
	}
}

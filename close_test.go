package main

import "testing"

func TestCloseConfirmation(t *testing.T) {
	app := NewApp()
	notifications := 0
	notify := func() { notifications++ }
	if app.preventClose(notify) || notifications != 0 {
		t.Fatal("close should be allowed before the frontend is ready")
	}
	app.EnableCloseConfirmation()
	if !app.preventClose(notify) || notifications != 1 {
		t.Fatal("close should be intercepted and reported to the frontend")
	}
	app.allowClose.Store(true)
	if app.preventClose(notify) || notifications != 1 {
		t.Fatal("approved close should proceed without another notification")
	}
}

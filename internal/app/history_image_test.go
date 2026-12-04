package app_test

// History's "Save PNG" (ux-spec §17.7): written to Downloads under a safe, unique name, opened, never a non-PNG.

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"testing"

	"github.com/crueber/cuisle/internal/apperr"
)

func TestHistory_SaveImage(t *testing.T) {
	ta := newTestApp(t)
	dir := t.TempDir()
	ta.Deps.Downloads = dir
	png := append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, 64)...)
	b64 := base64.StdEncoding.EncodeToString(png)

	mark := ta.networkCalls()
	p1, err := ta.Svc.History.SaveImage(ctx, "Iris Calloway – Quarter 25 Aug – 23 Nov 2026", b64)
	noErr(t, err, "SaveImage")
	if filepath.Dir(p1) != dir || filepath.Base(p1) != "Iris Calloway – Quarter 25 Aug – 23 Nov 2026.png" {
		t.Errorf("path = %s", p1)
	}
	got, _ := os.ReadFile(p1)
	if string(got) != string(png) {
		t.Error("the file is not the image that was sent")
	}
	p2, err := ta.Svc.History.SaveImage(ctx, "Iris Calloway – Quarter 25 Aug – 23 Nov 2026", "data:image/png;base64,"+b64)
	noErr(t, err, "SaveImage again")
	if filepath.Base(p2) != "Iris Calloway – Quarter 25 Aug – 23 Nov 2026 (2).png" {
		t.Errorf("second path = %s, want a (2) suffix (never overwrite)", p2)
	}
	if opened := ta.openedPaths(); len(opened) != 2 || opened[0] != p1 {
		t.Errorf("opened = %v, want both saved images", opened)
	}
	p3, err := ta.Svc.History.SaveImage(ctx, "../../etc/passwd", b64)
	noErr(t, err, "SaveImage with a hostile name")
	if filepath.Dir(p3) != dir || filepath.Base(p3) != "etcpasswd.png" {
		t.Errorf("hostile name saved as %s", p3)
	}
	for _, bad := range []string{"", "not base64!", base64.StdEncoding.EncodeToString([]byte("GIF89a"))} {
		if _, err := ta.Svc.History.SaveImage(ctx, "x", bad); !apperr.Is(err, apperr.Validation) {
			t.Errorf("SaveImage(%q) = %v, want validation", bad, err)
		}
	}
	ta.assertNoNetwork(mark, "SaveImage")
}

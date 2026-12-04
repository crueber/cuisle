package app

// History mode's "Save PNG" (ux-spec §17.7): the frontend draws the whole Timeline (every row, with the name and the
// counts above it) on a canvas; this writes it to the user's Downloads folder and opens it with the OS default app.
// Local only: no network. The image carries ticket keys, titles and names, like the screen it came from; it is written
// only because the user asked for it.

import (
	"bytes"
	"context"
	"encoding/base64"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"unicode"

	"github.com/crueber/cuisle/internal/apperr"
)

const maxHistoryImageBytes = 40 << 20

var pngMagic = []byte("\x89PNG\r\n\x1a\n")

// SaveImage writes a PNG (base64, as the canvas produced it) to Downloads as "<name>.png", adding " (2)", " (3)"… when
// the name is taken, then opens it. Returns the path. Errors: validation (not a PNG, too large, empty), db (the folder
// cannot be written).
func (s *HistoryService) SaveImage(ctx context.Context, name, pngBase64 string) (path string, err error) {
	defer s.d.guard("SaveImage", &err)
	if len(pngBase64) > maxHistoryImageBytes/3*4+8 {
		return "", apperr.Validationf("image", "That image is too large to save.")
	}
	data, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(pngBase64, "data:image/png;base64,"))
	if err != nil || !bytes.HasPrefix(data, pngMagic) {
		return "", apperr.Validationf("image", "That is not a PNG image.")
	}
	dir := s.d.Downloads
	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", apperr.Wrap(apperr.DB, "Cannot find your Downloads folder.", err)
		}
		dir = filepath.Join(home, "Downloads")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", apperr.Wrap(apperr.DB, "Cannot write to your Downloads folder.", err)
	}
	base := imageFileName(name)
	path = filepath.Join(dir, base+".png")
	for n := 2; ; n++ {
		if _, err := os.Lstat(path); os.IsNotExist(err) {
			break
		}
		if n > 999 {
			return "", apperr.New(apperr.Validation, "Too many images with that name in Downloads.")
		}
		path = filepath.Join(dir, base+" ("+strconv.Itoa(n)+").png")
	}
	// Atomic: a temp file in the same folder, then a rename that never replaces an existing file's content.
	tmp, err := os.CreateTemp(dir, ".cuisle-*.png")
	if err != nil {
		return "", apperr.Wrap(apperr.DB, "Cannot write to your Downloads folder.", err)
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		os.Remove(tmp.Name())
		return "", apperr.Wrap(apperr.DB, "Cannot write the image.", err)
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmp.Name())
		return "", apperr.Wrap(apperr.DB, "Cannot write the image.", err)
	}
	if err := os.Rename(tmp.Name(), path); err != nil {
		os.Remove(tmp.Name())
		return "", apperr.Wrap(apperr.DB, "Cannot write the image.", err)
	}
	if s.d.OpenFile != nil {
		if err := s.d.OpenFile(path); err != nil {
			s.d.log().Warn("could not open the saved image", "err", err)
		}
	}
	return path, nil
}

// imageFileName keeps letters, digits, spaces and - _ . – from name (a person and a period), at most 100 runes;
// "Cuisle history" when nothing is left. No path separators can survive.
func imageFileName(name string) string {
	var b strings.Builder
	n := 0
	for _, r := range name {
		if n >= 100 {
			break
		}
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == ' ' || r == '-' || r == '_' || r == '.' || r == '–' {
			b.WriteRune(r)
			n++
		}
	}
	out := strings.Trim(strings.TrimSpace(b.String()), ".")
	if out == "" {
		return "Cuisle history"
	}
	return out
}

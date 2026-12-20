// Package app embeds the monitored-endpoint configuration into every binary.
package app

import (
	"embed"
	"errors"
	"fmt"
	"io/fs"
)

// configFS holds config.yaml (gitignored, your endpoints) and config.example.yaml (committed).
// The glob keeps a fresh clone compiling before config.yaml exists; the binaries then fail
// fast at startup instead.
//
//go:embed config*.yaml
var configFS embed.FS

const (
	configFile        = "config.yaml"
	exampleConfigFile = "config.example.yaml"
)

// ConfigYAML returns the embedded config.yaml.
func ConfigYAML() ([]byte, error) {
	return readConfig(configFS)
}

// ExampleConfigYAML returns the committed example configuration.
func ExampleConfigYAML() ([]byte, error) {
	return fs.ReadFile(configFS, exampleConfigFile)
}

func readConfig(fsys fs.FS) ([]byte, error) {
	b, err := fs.ReadFile(fsys, configFile)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, fmt.Errorf("app/%s was not embedded: copy app/%s to app/%s (or run `task setup`) and rebuild",
			configFile, exampleConfigFile, configFile)
	}
	if err != nil {
		return nil, fmt.Errorf("read embedded %s: %w", configFile, err)
	}
	return b, nil
}

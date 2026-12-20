package app

import (
	"strings"
	"testing"
	"testing/fstest"
)

func TestExampleConfigIsEmbedded(t *testing.T) {
	b, err := ExampleConfigYAML()
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), "endpoints:") {
		t.Fatalf("example config has no endpoints section:\n%s", b)
	}
}

func TestMissingConfigNamesTheExample(t *testing.T) {
	fsys := fstest.MapFS{exampleConfigFile: {Data: []byte("endpoints: []\n")}}
	_, err := readConfig(fsys)
	if err == nil {
		t.Fatal("expected an error when config.yaml is missing")
	}
	for _, want := range []string{"config.yaml", "config.example.yaml", "task setup"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q does not mention %q", err, want)
		}
	}
}

func TestReadConfigReturnsTheFile(t *testing.T) {
	fsys := fstest.MapFS{configFile: {Data: []byte("x: 1\n")}}
	b, err := readConfig(fsys)
	if err != nil || string(b) != "x: 1\n" {
		t.Fatalf("got %q, %v", b, err)
	}
}

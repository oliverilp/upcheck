package awsenv

import (
	"errors"
	"testing"
)

func TestIsLambda(t *testing.T) {
	t.Setenv("AWS_LAMBDA_RUNTIME_API", "")
	if IsLambda() {
		t.Error("IsLambda without the runtime API variable")
	}
	t.Setenv("AWS_LAMBDA_RUNTIME_API", "127.0.0.1:9001")
	if !IsLambda() {
		t.Error("IsLambda with the runtime API variable")
	}
}

func TestRequireLocalDynamoDB(t *testing.T) {
	tests := []struct {
		url         string
		allowRemote bool
		wantErr     bool
	}{
		{"", false, true},
		{"http://localhost:8000", false, false},
		{"http://127.0.0.1:8000", false, false},
		{"http://[::1]:8000", false, false},
		{"https://dynamodb.eu-north-1.amazonaws.com", false, true},
		{"https://dynamodb.eu-north-1.amazonaws.com", true, false},
		{"", true, false},
	}
	for _, tt := range tests {
		t.Setenv(EnvDynamoDBURL, tt.url)
		err := RequireLocalDynamoDB(tt.allowRemote)
		if (err != nil) != tt.wantErr || (err != nil && !errors.Is(err, ErrRemoteAWS)) {
			t.Errorf("url %q allow %v: err = %v", tt.url, tt.allowRemote, err)
		}
	}
}

func TestGetenvAndTable(t *testing.T) {
	t.Setenv(EnvTable, "")
	if TableName() != "upcheck" {
		t.Errorf("default table = %q", TableName())
	}
	t.Setenv(EnvTable, "other")
	if TableName() != "other" {
		t.Errorf("table = %q", TableName())
	}
}

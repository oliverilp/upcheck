// Package contract defines the JSON wire types of API contract v1: status.json and the
// read-only API. These structs are the source of truth: `task types` generates
// web/src/api/types.ts from this package with tygo, so type names match the TypeScript
// ones exactly. tygo skips this file (see app/tygo.yaml).
//
// Rules for values: timestamps are UTC with whole seconds (see Time), slices are never
// nil (they must encode as [] and not null), and nullable numbers are pointers.
package contract

import "time"

// Time normalises a timestamp for the wire: UTC, whole seconds.
func Time(t time.Time) time.Time { return t.UTC().Truncate(time.Second) }

// Package dynamo is the DynamoDB store.Store: one table, every read a Query (eventually
// consistent), atomic ADD counters for rollups and a transaction for state transitions.
// Point it at DynamoDB Local with AWS_ENDPOINT_URL_DYNAMODB; there is no special code path.
package dynamo

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"golang.org/x/sync/errgroup"

	"github.com/oliverilp/upcheck/app/internal/monitor"
	"github.com/oliverilp/upcheck/app/internal/store"
)

const (
	checkTTL  = store.CheckTTL
	hourlyTTL = store.HourlyTTL

	// "total" is a DynamoDB reserved word, so every counter goes through a name placeholder.
	addCounters = "#total :total, #up :up, #lat :lat"
)

// Store implements store.Store on one DynamoDB table.
type Store struct {
	client *dynamodb.Client
	table  string
}

var _ store.Store = (*Store)(nil)

// New returns a store on an existing table (see CreateTable).
func New(client *dynamodb.Client, table string) *Store {
	return &Store{client: client, table: table}
}

type av = map[string]types.AttributeValue

func key(pk, sk string) av {
	return av{attrPK: &types.AttributeValueMemberS{Value: pk}, attrSK: &types.AttributeValueMemberS{Value: sk}}
}

func num(n int64) types.AttributeValue {
	return &types.AttributeValueMemberN{Value: fmt.Sprint(n)}
}

func str(s string) types.AttributeValue { return &types.AttributeValueMemberS{Value: s} }

// States implements store.CheckerStore: Query PK = "STATE".
func (s *Store) States(ctx context.Context) (map[string]monitor.State, error) {
	items, err := s.queryAll(ctx, &dynamodb.QueryInput{
		KeyConditionExpression:    aws.String("PK = :pk"),
		ExpressionAttributeValues: av{":pk": str(statePK)},
	})
	if err != nil {
		return nil, fmt.Errorf("query states: %w", err)
	}
	out := make(map[string]monitor.State, len(items))
	for _, item := range items {
		var it stateItem
		if err := attributevalue.UnmarshalMap(item, &it); err != nil {
			return nil, fmt.Errorf("decode state: %w", err)
		}
		out[it.SK] = it.state()
	}
	return out, nil
}

// EndpointIDs implements store.Reader: a keys-only Query PK = "STATE", in SK (id) order.
func (s *Store) EndpointIDs(ctx context.Context) ([]string, error) {
	items, err := s.queryAll(ctx, &dynamodb.QueryInput{
		KeyConditionExpression:    aws.String("PK = :pk"),
		ExpressionAttributeValues: av{":pk": str(statePK)},
		ProjectionExpression:      aws.String(attrSK),
	})
	if err != nil {
		return nil, fmt.Errorf("query endpoint ids: %w", err)
	}
	ids := make([]string, 0, len(items))
	for _, item := range items {
		if sk, ok := item[attrSK].(*types.AttributeValueMemberS); ok {
			ids = append(ids, sk.Value)
		}
	}
	return ids, nil
}

// RecordCheck implements store.CheckerStore: PutItem C#, then ADD to H# (returning the new
// totals) and D#. Three writes, 3 WCU.
func (s *Store) RecordCheck(ctx context.Context, r monitor.CheckResult) (monitor.Rollup, error) {
	item, err := attributevalue.MarshalMap(newCheckItem(r))
	if err != nil {
		return monitor.Rollup{}, fmt.Errorf("encode check: %w", err)
	}
	if _, err := s.client.PutItem(ctx, &dynamodb.PutItemInput{TableName: &s.table, Item: item}); err != nil {
		return monitor.Rollup{}, fmt.Errorf("put check %s: %w", r.EndpointID, err)
	}

	add := monitor.RollupOf(r)
	values := av{":total": num(add.Total), ":up": num(add.Up), ":lat": num(add.LatencySumMs)}
	pk := endpointPK(r.EndpointID)

	hourStart := monitor.HourStart(r.At)
	hourValues := av{":ttl": num(hourStart.Add(hourlyTTL).Unix())}
	for k, v := range values {
		hourValues[k] = v
	}
	out, err := s.client.UpdateItem(ctx, &dynamodb.UpdateItemInput{
		TableName:                 &s.table,
		Key:                       key(pk, hourSK(hourStart)),
		UpdateExpression:          aws.String("SET #ttl = if_not_exists(#ttl, :ttl) ADD " + addCounters),
		ExpressionAttributeNames:  map[string]string{"#ttl": attrTTL, "#total": "total", "#up": "upCount", "#lat": "latencySumMs"},
		ExpressionAttributeValues: hourValues,
		ReturnValues:              types.ReturnValueUpdatedNew,
	})
	if err != nil {
		return monitor.Rollup{}, fmt.Errorf("add to hourly rollup %s: %w", r.EndpointID, err)
	}
	var hour rollupItem
	if err := attributevalue.UnmarshalMap(out.Attributes, &hour); err != nil {
		return monitor.Rollup{}, fmt.Errorf("decode hourly rollup: %w", err)
	}

	if _, err := s.client.UpdateItem(ctx, &dynamodb.UpdateItemInput{
		TableName:                 &s.table,
		Key:                       key(pk, daySK(monitor.DayOf(r.At))),
		UpdateExpression:          aws.String("ADD " + addCounters),
		ExpressionAttributeNames:  map[string]string{"#total": "total", "#up": "upCount", "#lat": "latencySumMs"},
		ExpressionAttributeValues: values,
	}); err != nil {
		return monitor.Rollup{}, fmt.Errorf("add to daily rollup %s: %w", r.EndpointID, err)
	}
	return hour.rollup(), nil
}

// SaveState implements store.CheckerStore: PutItem STATE/<id>.
func (s *Store) SaveState(ctx context.Context, st monitor.State) error {
	item, err := attributevalue.MarshalMap(newStateItem(st))
	if err != nil {
		return fmt.Errorf("encode state: %w", err)
	}
	if _, err := s.client.PutItem(ctx, &dynamodb.PutItemInput{TableName: &s.table, Item: item}); err != nil {
		return fmt.Errorf("put state %s: %w", st.EndpointID, err)
	}
	return nil
}

// SaveTransition implements store.CheckerStore: one TransactWriteItems with the state and
// both incident copies (3 items, 6 WCU). If an incident copy isn't where it should be, the
// state is saved on its own and ErrIncidentMismatch is returned.
func (s *Store) SaveTransition(ctx context.Context, st monitor.State, tr monitor.Transition) error {
	state, err := attributevalue.MarshalMap(newStateItem(st))
	if err != nil {
		return fmt.Errorf("encode state: %w", err)
	}
	items := []types.TransactWriteItem{{Put: &types.Put{TableName: &s.table, Item: state}}}
	if tr.Opens() {
		global, perEndpoint := incidentItems(monitor.Incident{EndpointID: tr.EndpointID, StartedAt: tr.IncidentStart, Reason: tr.Reason})
		for _, it := range []incidentItem{global, perEndpoint} {
			item, err := attributevalue.MarshalMap(it)
			if err != nil {
				return fmt.Errorf("encode incident: %w", err)
			}
			items = append(items, types.TransactWriteItem{Put: &types.Put{
				TableName:           &s.table,
				Item:                item,
				ConditionExpression: aws.String("attribute_not_exists(PK)"),
			}})
		}
	} else {
		items = append(items, s.closeIncident(tr.EndpointID, tr.IncidentStart, tr.At)...)
	}

	err = s.transact(ctx, items)
	if !isConditionFailure(err) {
		if err != nil {
			return fmt.Errorf("save transition %s %s→%s: %w", tr.EndpointID, tr.From, tr.To, err)
		}
		return nil
	}
	if err := s.SaveState(ctx, st); err != nil {
		return err
	}
	if tr.Opens() {
		return fmt.Errorf("%w: incident %s at %s already exists", store.ErrIncidentMismatch, tr.EndpointID, tr.IncidentStart.Format(time.RFC3339))
	}
	return fmt.Errorf("%w: no incident %s at %s to close", store.ErrIncidentMismatch, tr.EndpointID, tr.IncidentStart.Format(time.RFC3339))
}

// Retire implements store.CheckerStore: delete STATE/<id> and, if the endpoint was down,
// close its incident. A missing incident doesn't stop the delete.
func (s *Store) Retire(ctx context.Context, st monitor.State, at time.Time) error {
	del := types.TransactWriteItem{Delete: &types.Delete{TableName: &s.table, Key: key(statePK, st.EndpointID)}}
	if st.Status == monitor.StatusDown {
		err := s.transact(ctx, append([]types.TransactWriteItem{del}, s.closeIncident(st.EndpointID, st.Since, at)...))
		if !isConditionFailure(err) {
			if err != nil {
				return fmt.Errorf("retire %s: %w", st.EndpointID, err)
			}
			return nil
		}
	}
	if _, err := s.client.DeleteItem(ctx, &dynamodb.DeleteItemInput{TableName: &s.table, Key: key(statePK, st.EndpointID)}); err != nil {
		return fmt.Errorf("retire %s: %w", st.EndpointID, err)
	}
	return nil
}

func (s *Store) closeIncident(endpointID string, start, end time.Time) []types.TransactWriteItem {
	update := func(pk, sk string) types.TransactWriteItem {
		return types.TransactWriteItem{Update: &types.Update{
			TableName:                 &s.table,
			Key:                       key(pk, sk),
			UpdateExpression:          aws.String("SET endedAt = :end"),
			ConditionExpression:       aws.String("attribute_exists(PK)"),
			ExpressionAttributeValues: av{":end": num(end.Unix())},
		}}
	}
	return []types.TransactWriteItem{
		update(incidentPK, incidentSK(start, endpointID)),
		update(endpointPK(endpointID), epIncidentSK(start)),
	}
}

func (s *Store) transact(ctx context.Context, items []types.TransactWriteItem) error {
	_, err := s.client.TransactWriteItems(ctx, &dynamodb.TransactWriteItemsInput{TransactItems: items})
	return err
}

func isConditionFailure(err error) bool {
	var tce *types.TransactionCanceledException
	if !errors.As(err, &tce) {
		return false
	}
	for _, r := range tce.CancellationReasons {
		if aws.ToString(r.Code) == "ConditionalCheckFailed" {
			return true
		}
	}
	return false
}

// Checks implements store.Reader: Query PK = EP#id AND SK BETWEEN C#from AND C#to.
func (s *Store) Checks(ctx context.Context, ep string, from, to time.Time) ([]monitor.CheckResult, error) {
	items, err := s.queryBetween(ctx, endpointPK(ep), checkSK(from), checkSK(to))
	if err != nil {
		return nil, fmt.Errorf("query checks %s: %w", ep, err)
	}
	out := make([]monitor.CheckResult, 0, len(items))
	for _, item := range items {
		var it checkItem
		if err := attributevalue.UnmarshalMap(item, &it); err != nil {
			return nil, fmt.Errorf("decode check: %w", err)
		}
		out = append(out, it.result(ep))
	}
	return out, nil
}

// HourlyRollups implements store.Reader: Query PK = EP#id AND SK BETWEEN H#from AND H#to.
func (s *Store) HourlyRollups(ctx context.Context, ep string, from, to time.Time) ([]store.TimedRollup, error) {
	items, err := s.queryBetween(ctx, endpointPK(ep), hourSK(from), hourSK(to))
	if err != nil {
		return nil, fmt.Errorf("query hourly rollups %s: %w", ep, err)
	}
	out := make([]store.TimedRollup, 0, len(items))
	for _, item := range items {
		var it rollupItem
		if err := attributevalue.UnmarshalMap(item, &it); err != nil {
			return nil, fmt.Errorf("decode hourly rollup: %w", err)
		}
		out = append(out, store.TimedRollup{Start: unixSK(it.SK, hourPrefix), Rollup: it.rollup()})
	}
	return out, nil
}

// DailyRollups implements store.Reader: Query PK = EP#id AND SK BETWEEN D#from AND D#to.
func (s *Store) DailyRollups(ctx context.Context, ep, fromDate, toDate string) ([]store.DatedRollup, error) {
	items, err := s.queryBetween(ctx, endpointPK(ep), daySK(fromDate), daySK(toDate))
	if err != nil {
		return nil, fmt.Errorf("query daily rollups %s: %w", ep, err)
	}
	out := make([]store.DatedRollup, 0, len(items))
	for _, item := range items {
		var it rollupItem
		if err := attributevalue.UnmarshalMap(item, &it); err != nil {
			return nil, fmt.Errorf("decode daily rollup: %w", err)
		}
		out = append(out, store.DatedRollup{Date: strings.TrimPrefix(it.SK, dayPrefix), Rollup: it.rollup()})
	}
	return out, nil
}

// Incidents implements store.Reader: Query PK = "INC" (all endpoints) or
// PK = EP#id AND begins_with(SK, "I#"), newest first, with Limit.
func (s *Store) Incidents(ctx context.Context, ep string, limit int) ([]monitor.Incident, error) {
	in := &dynamodb.QueryInput{
		TableName:                 &s.table,
		KeyConditionExpression:    aws.String("PK = :pk"),
		ExpressionAttributeValues: av{":pk": str(incidentPK)},
		ScanIndexForward:          aws.Bool(false),
		Limit:                     aws.Int32(int32(min(max(limit, 1), 1000))), //nolint:gosec // bounded above
	}
	if ep != "" {
		in.KeyConditionExpression = aws.String("PK = :pk AND begins_with(SK, :prefix)")
		in.ExpressionAttributeValues = av{":pk": str(endpointPK(ep)), ":prefix": str(epIncidentPref)}
	}
	out, err := s.client.Query(ctx, in)
	if err != nil {
		return nil, fmt.Errorf("query incidents: %w", err)
	}
	incs := make([]monitor.Incident, 0, len(out.Items))
	for _, item := range out.Items {
		var it incidentItem
		if err := attributevalue.UnmarshalMap(item, &it); err != nil {
			return nil, fmt.Errorf("decode incident: %w", err)
		}
		incs = append(incs, it.incident())
	}
	return incs, nil
}

func (s *Store) queryBetween(ctx context.Context, pk, fromSK, toSK string) ([]av, error) {
	return s.queryAll(ctx, &dynamodb.QueryInput{
		KeyConditionExpression:    aws.String("PK = :pk AND SK BETWEEN :from AND :to"),
		ExpressionAttributeValues: av{":pk": str(pk), ":from": str(fromSK), ":to": str(toSK)},
	})
}

// queryAll follows pagination (a Query page holds at most 1 MB).
func (s *Store) queryAll(ctx context.Context, in *dynamodb.QueryInput) ([]av, error) {
	in.TableName = &s.table
	var items []av
	p := dynamodb.NewQueryPaginator(s.client, in)
	for p.HasMorePages() {
		page, err := p.NextPage(ctx)
		if err != nil {
			return nil, err
		}
		items = append(items, page.Items...)
	}
	return items, nil
}

// Load implements store.Store with BatchWriteItem (25 puts per request, 4 at a time).
func (s *Store) Load(ctx context.Context, b store.Bulk) error {
	var items []any
	for _, c := range b.Checks {
		items = append(items, newCheckItem(c))
	}
	for ep, rs := range b.Hourly {
		for _, r := range rs {
			items = append(items, rollupItem{
				PK: endpointPK(ep), SK: hourSK(r.Start), Total: r.Total, UpCount: r.Up, LatencySumMs: r.LatencySumMs,
				TTL: r.Start.Add(hourlyTTL).Unix(),
			})
		}
	}
	for ep, rs := range b.Daily {
		for _, r := range rs {
			items = append(items, rollupItem{PK: endpointPK(ep), SK: daySK(r.Date), Total: r.Total, UpCount: r.Up, LatencySumMs: r.LatencySumMs})
		}
	}
	for _, st := range b.States {
		items = append(items, newStateItem(st))
	}
	for _, inc := range b.Incidents {
		global, perEndpoint := incidentItems(inc)
		items = append(items, global, perEndpoint)
	}

	g, ctx := errgroup.WithContext(ctx)
	g.SetLimit(4)
	for start := 0; start < len(items); start += 25 {
		chunk := items[start:min(start+25, len(items))]
		g.Go(func() error { return s.batchPut(ctx, chunk) })
	}
	return g.Wait()
}

func (s *Store) batchPut(ctx context.Context, chunk []any) error {
	reqs := make([]types.WriteRequest, 0, len(chunk))
	for _, it := range chunk {
		item, err := attributevalue.MarshalMap(it)
		if err != nil {
			return fmt.Errorf("encode item: %w", err)
		}
		reqs = append(reqs, types.WriteRequest{PutRequest: &types.PutRequest{Item: item}})
	}
	pending := map[string][]types.WriteRequest{s.table: reqs}
	for attempt := 0; len(pending[s.table]) > 0; attempt++ {
		if attempt > 0 {
			if attempt > 8 {
				return fmt.Errorf("batch write: %d items still unprocessed", len(pending[s.table]))
			}
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(time.Duration(attempt) * 100 * time.Millisecond):
			}
		}
		out, err := s.client.BatchWriteItem(ctx, &dynamodb.BatchWriteItemInput{RequestItems: pending})
		if err != nil {
			return fmt.Errorf("batch write: %w", err)
		}
		pending = out.UnprocessedItems
	}
	return nil
}

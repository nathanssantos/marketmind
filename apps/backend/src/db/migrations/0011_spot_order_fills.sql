ALTER TABLE "orders" ADD COLUMN "last_counted_trade_id" bigint;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "cancel_requested_at" bigint;--> statement-breakpoint
ALTER TABLE "trade_executions" ADD COLUMN "rest_of_execution_id" varchar(255);
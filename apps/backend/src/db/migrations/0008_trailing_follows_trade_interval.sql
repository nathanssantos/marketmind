ALTER TABLE "auto_trading_config" ALTER COLUMN "use_adx_filter" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE "auto_trading_config" ALTER COLUMN "use_trend_filter" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE "auto_trading_config" ALTER COLUMN "use_choppiness_filter" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE "auto_trading_config" ALTER COLUMN "use_vwap_filter" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE "auto_trading_config" ALTER COLUMN "tp_calculation_mode" SET DEFAULT 'default';--> statement-breakpoint
ALTER TABLE "auto_trading_config" ALTER COLUMN "trailing_stop_indicator_interval" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "auto_trading_config" ALTER COLUMN "trailing_stop_indicator_interval" DROP NOT NULL;--> statement-breakpoint
UPDATE "auto_trading_config" SET "trailing_stop_indicator_interval" = NULL WHERE "trailing_stop_indicator_interval" = '30m';

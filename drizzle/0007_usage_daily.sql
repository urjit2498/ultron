CREATE TABLE "usage_daily" (
	"day" text NOT NULL,
	"metric" text NOT NULL,
	"amount" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "usage_daily_day_metric_pk" PRIMARY KEY("day","metric")
);

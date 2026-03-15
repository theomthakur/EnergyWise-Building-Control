CREATE EXTENSION IF NOT EXISTS timescaledb;

CREATE TABLE IF NOT EXISTS telemetry_events (
  ts TIMESTAMPTZ NOT NULL,
  building_id TEXT NOT NULL,
  floor_id TEXT NOT NULL,
  room_id TEXT NOT NULL,
  occupancy SMALLINT NOT NULL,
  power_watts DOUBLE PRECISION NOT NULL,
  temp_c DOUBLE PRECISION,
  humidity_pct DOUBLE PRECISION,
  co2_ppm DOUBLE PRECISION
);

SELECT create_hypertable('telemetry_events', 'ts', if_not_exists => TRUE);

CREATE TABLE IF NOT EXISTS room_latest (
  building_id TEXT NOT NULL,
  floor_id TEXT NOT NULL,
  room_id TEXT NOT NULL,
  occupancy SMALLINT NOT NULL,
  power_watts DOUBLE PRECISION NOT NULL,
  temp_c DOUBLE PRECISION,
  humidity_pct DOUBLE PRECISION,
  co2_ppm DOUBLE PRECISION,
  last_seen TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (building_id, floor_id, room_id)
);

CREATE TABLE IF NOT EXISTS tariff_windows (
  id BIGSERIAL PRIMARY KEY,
  starts_at TIME NOT NULL,
  ends_at TIME NOT NULL,
  price_per_kwh DOUBLE PRECISION NOT NULL,
  label TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS optimization_runs (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  objective_value DOUBLE PRECISION NOT NULL,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS schedules (
  id BIGSERIAL PRIMARY KEY,
  run_id BIGINT REFERENCES optimization_runs(id),
  building_id TEXT NOT NULL,
  floor_id TEXT NOT NULL,
  room_id TEXT NOT NULL,
  hvac_mode TEXT NOT NULL,
  hvac_setpoint_c DOUBLE PRECISION NOT NULL,
  lights_level_pct INTEGER NOT NULL,
  effective_from TIMESTAMPTZ NOT NULL,
  effective_to TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS control_events (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  building_id TEXT NOT NULL,
  floor_id TEXT NOT NULL,
  room_id TEXT NOT NULL,
  command_topic TEXT NOT NULL,
  command_payload JSONB NOT NULL,
  status TEXT NOT NULL,
  ack_at TIMESTAMPTZ
);

INSERT INTO tariff_windows (starts_at, ends_at, price_per_kwh, label)
VALUES
  ('00:00', '06:00', 0.12, 'off_peak_night'),
  ('06:00', '16:00', 0.18, 'mid_peak_day'),
  ('16:00', '21:00', 0.34, 'on_peak_evening'),
  ('21:00', '23:59', 0.15, 'off_peak_night')
ON CONFLICT DO NOTHING;

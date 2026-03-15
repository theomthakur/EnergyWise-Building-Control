const mqtt = require("mqtt");
const express = require("express");
const { Pool } = require("pg");
const { InfluxDB, Point } = require("@influxdata/influxdb-client");
require("dotenv").config();

const MQTT_URL = process.env.MQTT_URL || "mqtt://mosquitto:1883";
const MQTT_TOPIC = process.env.MQTT_TOPIC || "buildings/+/floors/+/rooms/+/telemetry";
const INFLUX_URL = process.env.INFLUX_URL || "http://influxdb:8086";
const INFLUX_TOKEN = process.env.INFLUX_TOKEN || "smart-energy-token";
const INFLUX_ORG = process.env.INFLUX_ORG || "smart-energy";
const INFLUX_BUCKET = process.env.INFLUX_BUCKET || "building_metrics";
const POSTGRES_URL = process.env.POSTGRES_URL || "postgresql://energy:energy@timescaledb:5432/energy";
const PORT = Number(process.env.PORT || 3000);

const influx = new InfluxDB({ url: INFLUX_URL, token: INFLUX_TOKEN });
const writeApi = influx.getWriteApi(INFLUX_ORG, INFLUX_BUCKET, "ns");
writeApi.useDefaultTags({ service: "ingestor" });

const pgPool = new Pool({ connectionString: POSTGRES_URL });
const mqttClient = mqtt.connect(MQTT_URL);

let processedMessages = 0;
let failedMessages = 0;
let lastMessageAt = null;

function parseTopic(topic) {
  const match = topic.match(/^buildings\/([^/]+)\/floors\/([^/]+)\/rooms\/([^/]+)\/telemetry$/);
  if (!match) {
    return null;
  }
  return {
    buildingId: match[1],
    floorId: match[2],
    roomId: match[3],
  };
}

function asNumber(value, fallback = null) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

async function persistToTimescale(meta, payload) {
  const ts = payload.ts ? new Date(payload.ts) : new Date();
  const occupied = payload.occupancy ? 1 : 0;

  const values = [
    ts,
    meta.buildingId,
    meta.floorId,
    meta.roomId,
    occupied,
    asNumber(payload.power_watts, 0),
    asNumber(payload.temp_c, null),
    asNumber(payload.humidity_pct, null),
    asNumber(payload.co2_ppm, null),
  ];

  await pgPool.query(
    `INSERT INTO telemetry_events
      (ts, building_id, floor_id, room_id, occupancy, power_watts, temp_c, humidity_pct, co2_ppm)
     VALUES
      ($1, $2, $3, $4, $5, $6, $7, $8, $9);`,
    values
  );

  await pgPool.query(
    `INSERT INTO room_latest
      (building_id, floor_id, room_id, occupancy, power_watts, temp_c, humidity_pct, co2_ppm, last_seen)
     VALUES
      ($2, $3, $4, $5, $6, $7, $8, $9, $1)
     ON CONFLICT (building_id, floor_id, room_id)
     DO UPDATE SET
      occupancy = EXCLUDED.occupancy,
      power_watts = EXCLUDED.power_watts,
      temp_c = EXCLUDED.temp_c,
      humidity_pct = EXCLUDED.humidity_pct,
      co2_ppm = EXCLUDED.co2_ppm,
      last_seen = EXCLUDED.last_seen;`,
    values
  );
}

function persistToInflux(meta, payload) {
  const point = new Point("room_telemetry")
    .tag("building_id", meta.buildingId)
    .tag("floor_id", meta.floorId)
    .tag("room_id", meta.roomId)
    .intField("occupancy", payload.occupancy ? 1 : 0)
    .floatField("power_watts", asNumber(payload.power_watts, 0));

  const temp = asNumber(payload.temp_c, null);
  const humidity = asNumber(payload.humidity_pct, null);
  const co2 = asNumber(payload.co2_ppm, null);

  if (temp !== null) {
    point.floatField("temp_c", temp);
  }
  if (humidity !== null) {
    point.floatField("humidity_pct", humidity);
  }
  if (co2 !== null) {
    point.floatField("co2_ppm", co2);
  }

  if (payload.ts) {
    point.timestamp(new Date(payload.ts));
  }

  writeApi.writePoint(point);
}

mqttClient.on("connect", () => {
  console.log(`[ingestor] Connected to MQTT broker at ${MQTT_URL}`);
  mqttClient.subscribe(MQTT_TOPIC, { qos: 1 }, (err) => {
    if (err) {
      console.error("[ingestor] Failed to subscribe:", err.message);
      return;
    }
    console.log(`[ingestor] Subscribed to ${MQTT_TOPIC}`);
  });
});

mqttClient.on("message", async (topic, buf) => {
  const meta = parseTopic(topic);
  if (!meta) {
    return;
  }

  try {
    const payload = JSON.parse(buf.toString("utf8"));
    persistToInflux(meta, payload);
    await persistToTimescale(meta, payload);

    processedMessages += 1;
    lastMessageAt = new Date().toISOString();
  } catch (err) {
    failedMessages += 1;
    console.error("[ingestor] Message processing failed:", err.message);
  }
});

mqttClient.on("error", (err) => {
  console.error("[ingestor] MQTT error:", err.message);
});

const app = express();

app.get("/health", async (_req, res) => {
  try {
    await pgPool.query("SELECT 1");
    res.status(200).json({
      status: "ok",
      processedMessages,
      failedMessages,
      lastMessageAt,
    });
  } catch (err) {
    res.status(500).json({ status: "error", error: err.message });
  }
});

app.get("/stats", (_req, res) => {
  res.json({ processedMessages, failedMessages, lastMessageAt });
});

app.listen(PORT, () => {
  console.log(`[ingestor] HTTP health endpoint listening on :${PORT}`);
});

process.on("SIGTERM", async () => {
  try {
    await writeApi.close();
    await pgPool.end();
    mqttClient.end(true);
  } finally {
    process.exit(0);
  }
});

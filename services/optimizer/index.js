const mqtt = require("mqtt");
const { Pool } = require("pg");
const { InfluxDB } = require("@influxdata/influxdb-client");
require("dotenv").config();

const MQTT_URL = process.env.MQTT_URL || "mqtt://mosquitto:1883";
const INFLUX_URL = process.env.INFLUX_URL || "http://influxdb:8086";
const INFLUX_TOKEN = process.env.INFLUX_TOKEN || "smart-energy-token";
const INFLUX_ORG = process.env.INFLUX_ORG || "smart-energy";
const INFLUX_BUCKET = process.env.INFLUX_BUCKET || "building_metrics";
const POSTGRES_URL = process.env.POSTGRES_URL || "postgresql://energy:energy@timescaledb:5432/energy";
const INTERVAL_SEC = Number(process.env.OPTIMIZER_INTERVAL_SEC || 60);

const pgPool = new Pool({ connectionString: POSTGRES_URL });
const mqttClient = mqtt.connect(MQTT_URL);
const influx = new InfluxDB({ url: INFLUX_URL, token: INFLUX_TOKEN });
const queryApi = influx.getQueryApi(INFLUX_ORG);

function isPeakHour(now = new Date()) {
  const hour = now.getHours();
  return hour >= 16 && hour < 21;
}

function optimizeSchedule({ occupancy, tempC }) {
  const peak = isPeakHour();
  const occupied = occupancy >= 1;

  let hvacMode = "cool";
  let hvacSetpointC = occupied ? 22 : 26;
  let lightsLevelPct = occupied ? 100 : 0;

  if (!occupied && peak) {
    hvacMode = "eco";
    hvacSetpointC = 28;
    lightsLevelPct = 0;
  }

  if (tempC !== null && tempC < 19) {
    hvacMode = "heat";
    hvacSetpointC = occupied ? 21 : 18;
  }

  const estimatedPowerWatts = occupied ? 1200 : peak ? 250 : 500;

  return {
    hvacMode,
    hvacSetpointC,
    lightsLevelPct,
    estimatedPowerWatts,
    objectiveValue: estimatedPowerWatts,
  };
}

async function getRecentPowerFromInflux(buildingId, floorId, roomId) {
  const flux = `
    from(bucket: "${INFLUX_BUCKET}")
      |> range(start: -30m)
      |> filter(fn: (r) => r._measurement == "room_telemetry")
      |> filter(fn: (r) => r.building_id == "${buildingId}" and r.floor_id == "${floorId}" and r.room_id == "${roomId}")
      |> filter(fn: (r) => r._field == "power_watts")
      |> mean()
  `;

  return new Promise((resolve, reject) => {
    let value = null;

    queryApi.queryRows(flux, {
      next(row, tableMeta) {
        const obj = tableMeta.toObject(row);
        value = Number(obj._value);
      },
      error(err) {
        reject(err);
      },
      complete() {
        resolve(Number.isFinite(value) ? value : null);
      },
    });
  });
}

async function runOptimizerCycle() {
  const rooms = await pgPool.query(`
    SELECT building_id, floor_id, room_id, occupancy, temp_c
    FROM room_latest
    WHERE last_seen > NOW() - INTERVAL '1 day';
  `);

  for (const room of rooms.rows) {
    const avgPower = await getRecentPowerFromInflux(room.building_id, room.floor_id, room.room_id).catch(() => null);
    const schedule = optimizeSchedule({
      occupancy: room.occupancy,
      tempC: room.temp_c === null ? null : Number(room.temp_c),
    });

    const reason = avgPower !== null && avgPower > 1500 ? "high_recent_load" : "standard_cycle";

    const insertRun = await pgPool.query(
      `INSERT INTO optimization_runs (objective_value, notes) VALUES ($1, $2) RETURNING id;`,
      [schedule.objectiveValue, `reason=${reason}`]
    );

    const runId = insertRun.rows[0].id;

    await pgPool.query(
      `INSERT INTO schedules
      (run_id, building_id, floor_id, room_id, hvac_mode, hvac_setpoint_c, lights_level_pct, effective_from, effective_to)
      VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW() + INTERVAL '1 hour');`,
      [
        runId,
        room.building_id,
        room.floor_id,
        room.room_id,
        schedule.hvacMode,
        schedule.hvacSetpointC,
        schedule.lightsLevelPct,
      ]
    );

    const command = {
      ts: new Date().toISOString(),
      hvac_mode: schedule.hvacMode,
      hvac_setpoint_c: schedule.hvacSetpointC,
      lights_level_pct: schedule.lightsLevelPct,
      reason,
    };

    const topic = `buildings/${room.building_id}/floors/${room.floor_id}/rooms/${room.room_id}/commands`;

    mqttClient.publish(topic, JSON.stringify(command), { qos: 1 }, async (err) => {
      await pgPool.query(
        `INSERT INTO control_events
         (building_id, floor_id, room_id, command_topic, command_payload, status)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6);`,
        [
          room.building_id,
          room.floor_id,
          room.room_id,
          topic,
          JSON.stringify(command),
          err ? "publish_failed" : "published",
        ]
      );

      if (err) {
        console.error("[optimizer] publish failed", err.message);
      }
    });
  }

  console.log(`[optimizer] cycle complete; processed ${rooms.rowCount} rooms`);
}

mqttClient.on("connect", () => {
  console.log(`[optimizer] Connected to MQTT broker at ${MQTT_URL}`);
});

setInterval(() => {
  runOptimizerCycle().catch((err) => {
    console.error("[optimizer] cycle failed", err.message);
  });
}, INTERVAL_SEC * 1000);

runOptimizerCycle().catch((err) => {
  console.error("[optimizer] initial cycle failed", err.message);
});

process.on("SIGTERM", async () => {
  try {
    await pgPool.end();
    mqttClient.end(true);
  } finally {
    process.exit(0);
  }
});

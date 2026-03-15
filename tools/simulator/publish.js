const mqtt = require("mqtt");

const MQTT_URL = process.env.MQTT_URL || "mqtt://localhost:1883";
const BUILDING_ID = process.env.BUILDING_ID || "bldg-a";
const FLOOR_ID = process.env.FLOOR_ID || "1";
const ROOM_IDS = (process.env.ROOM_IDS || "101,102,103").split(",");
const INTERVAL_MS = Number(process.env.INTERVAL_MS || 5000);

const client = mqtt.connect(MQTT_URL);

function rand(min, max) {
  return Math.random() * (max - min) + min;
}

function samplePayload() {
  const occupancy = Math.random() > 0.4;
  return {
    ts: new Date().toISOString(),
    occupancy,
    power_watts: Number((occupancy ? rand(400, 1600) : rand(40, 200)).toFixed(2)),
    temp_c: Number(rand(20, 27).toFixed(2)),
    humidity_pct: Number(rand(35, 60).toFixed(2)),
    co2_ppm: Number((occupancy ? rand(600, 1100) : rand(430, 650)).toFixed(2)),
  };
}

client.on("connect", () => {
  console.log(`[simulator] connected to ${MQTT_URL}`);

  setInterval(() => {
    for (const roomId of ROOM_IDS) {
      const topic = `buildings/${BUILDING_ID}/floors/${FLOOR_ID}/rooms/${roomId}/telemetry`;
      const payload = samplePayload();
      client.publish(topic, JSON.stringify(payload), { qos: 1 });
      console.log(`[simulator] -> ${topic} ${JSON.stringify(payload)}`);
    }
  }, INTERVAL_MS);
});

client.on("error", (err) => {
  console.error("[simulator] mqtt error", err.message);
});

# Smart Energy Management for Buildings

## Project Title

EnergyWise Building Control

## Project Summary

Designed and built an end-to-end IoT platform that collects real-time occupancy and power telemetry from room-level sensor nodes, streams data through MQTT, stores high-frequency metrics in time-series databases, and runs an optimization engine to generate energy-efficient HVAC and lighting schedules. The system includes live dashboards for operational visibility and supports cloud-native deployment patterns for scalability and reliability.

## Tech Stack

- Embedded and edge: C/C++, ESP32
- Messaging: MQTT (Mosquitto)
- Backend services: Node.js
- Time-series and analytics storage: InfluxDB, TimescaleDB (PostgreSQL)
- Visualization: Grafana
- Deployment and orchestration: Docker Compose, Kubernetes

## Architecture

1. ESP32 nodes publish telemetry to MQTT topics:
   - `buildings/{building}/floors/{floor}/rooms/{room}/telemetry`
2. `ingestor` service subscribes, validates data, writes:
   - InfluxDB measurement: `room_telemetry`
   - TimescaleDB tables: `telemetry_events`, `room_latest`
3. `optimizer` service runs every minute:
   - Reads latest room state and recent power
   - Builds HVAC and lighting schedules
   - Stores schedules in TimescaleDB
   - Publishes control commands to:
     - `buildings/{building}/floors/{floor}/rooms/{room}/commands`
4. Grafana visualizes telemetry and control actions.

## Quickstart (Docker Compose)

Prerequisites:

- Docker Desktop
- Node.js 20+ (only needed for local simulator)

Start core services:

```bash
docker compose up --build -d
```

Check health:

```bash
curl http://localhost:3000/health
```

Run telemetry simulator:

```bash
cd tools/simulator
npm install
npm start
```

Open dashboards:

- Grafana: http://localhost:3001 (admin/admin)
- InfluxDB UI: http://localhost:8086

## MQTT Payload Example

Topic:

`buildings/bldg-a/floors/1/rooms/101/telemetry`

Payload:

```json
{
  "ts": "2026-03-15T17:50:00.000Z",
  "occupancy": true,
  "power_watts": 912.4,
  "temp_c": 23.2,
  "humidity_pct": 41.8,
  "co2_ppm": 780.0
}
```

## Services

### Ingestor

- Path: `services/ingestor`
- Health endpoint: `GET /health`
- Stats endpoint: `GET /stats`

### Optimizer

- Path: `services/optimizer`
- Interval controlled by `OPTIMIZER_INTERVAL_SEC`
- Heuristic policy:
  - Occupied: comfort setpoints and lights on
  - Unoccupied + peak hours: eco HVAC setpoint and lights off

## Database Schema

TimescaleDB schema is initialized from:

- `timescaledb/init/001_init.sql`

Includes:

- `telemetry_events` hypertable
- `room_latest`
- `tariff_windows`
- `optimization_runs`
- `schedules`
- `control_events`

## Kubernetes

Manifest:

- `k8s/smart-energy.yaml`

Apply with:

```bash
kubectl apply -f k8s/smart-energy.yaml
```

Note: for production, replace in-cluster demo DB deployments with managed services and persistent volumes.

## ESP32 Firmware

Firmware example:

- `esp32/energy_node/energy_node.ino`

It publishes occupancy, power, temperature, humidity, and CO2 telemetry periodically.

## Resume-ready outcomes to target

- 15%+ reduction in HVAC/lighting energy through occupancy-aware schedules
- <3s telemetry-to-dashboard latency
- >99% ingestion success rate under intermittent network conditions
- Comfort SLA tracked as percent time in target temperature band

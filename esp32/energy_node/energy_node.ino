#include <WiFi.h>
#include <PubSubClient.h>

const char* WIFI_SSID = "YOUR_WIFI_SSID";
const char* WIFI_PASS = "YOUR_WIFI_PASSWORD";
const char* MQTT_HOST = "192.168.1.100";
const int MQTT_PORT = 1883;

const char* BUILDING_ID = "bldg-a";
const char* FLOOR_ID = "1";
const char* ROOM_ID = "101";

const int PIR_PIN = 27;
const int TEMP_PIN = 34;   // Mock analog pin for temp sensor
const int POWER_PIN = 35;  // Mock analog pin for current sensor

WiFiClient wifiClient;
PubSubClient mqttClient(wifiClient);

unsigned long lastPublishMs = 0;
const unsigned long PUBLISH_INTERVAL_MS = 5000;

void connectWifi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);

  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
  }
}

void connectMqtt() {
  while (!mqttClient.connected()) {
    String clientId = "esp32-energy-" + String((uint32_t)ESP.getEfuseMac(), HEX);
    mqttClient.connect(clientId.c_str());
    delay(250);
  }
}

float readTempC() {
  int raw = analogRead(TEMP_PIN);
  return 18.0 + (raw / 4095.0) * 12.0;
}

float readPowerWatts(bool occupied) {
  int raw = analogRead(POWER_PIN);
  float base = occupied ? 400.0 : 50.0;
  return base + (raw / 4095.0) * 1100.0;
}

float readHumidityPct() {
  return 38.0 + (millis() % 2200) / 100.0;
}

float readCo2Ppm(bool occupied) {
  return occupied ? 700.0 + (millis() % 400) : 430.0 + (millis() % 140);
}

void publishTelemetry() {
  bool occupied = digitalRead(PIR_PIN) == HIGH;
  float tempC = readTempC();
  float powerWatts = readPowerWatts(occupied);
  float humidityPct = readHumidityPct();
  float co2Ppm = readCo2Ppm(occupied);

  char topic[128];
  snprintf(topic, sizeof(topic), "buildings/%s/floors/%s/rooms/%s/telemetry", BUILDING_ID, FLOOR_ID, ROOM_ID);

  char payload[256];
  snprintf(
      payload,
      sizeof(payload),
      "{\"ts\":\"%lu\",\"occupancy\":%s,\"power_watts\":%.2f,\"temp_c\":%.2f,\"humidity_pct\":%.2f,\"co2_ppm\":%.2f}",
      millis(),
      occupied ? "true" : "false",
      powerWatts,
      tempC,
      humidityPct,
      co2Ppm);

  mqttClient.publish(topic, payload, true);
}

void setup() {
  pinMode(PIR_PIN, INPUT);
  analogReadResolution(12);

  connectWifi();
  mqttClient.setServer(MQTT_HOST, MQTT_PORT);
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    connectWifi();
  }

  if (!mqttClient.connected()) {
    connectMqtt();
  }

  mqttClient.loop();

  unsigned long now = millis();
  if (now - lastPublishMs >= PUBLISH_INTERVAL_MS) {
    publishTelemetry();
    lastPublishMs = now;
  }
}

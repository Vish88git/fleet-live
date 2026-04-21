require("dotenv").config();
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, "public")));

// ─────────────────────────────────────────────
// VEHICLE STATE
// This is the live state of the fleet.
// In production this would come from your database
// and be updated by real vehicle telematics.
// ─────────────────────────────────────────────
const vehicles = [
  {
    id: "VH001",
    make: "Ford",
    model: "Transit",
    type: "ICE",
    status: "active",
    fuelPct: 78,
    socPct: null,
    speed: 0,
    driver: "Rahul Verma",
    lat: 12.9716,
    lng: 77.5946,
  },
  {
    id: "VH002",
    make: "Ford",
    model: "E-Transit",
    type: "EV",
    status: "charging",
    fuelPct: null,
    socPct: 62,
    speed: 0,
    driver: "Priya Sharma",
    lat: 12.98,
    lng: 77.61,
  },
  {
    id: "VH003",
    make: "Ford",
    model: "Ranger",
    type: "ICE",
    status: "active",
    fuelPct: 45,
    socPct: null,
    speed: 0,
    driver: "Arjun Mehta",
    lat: 12.96,
    lng: 77.58,
  },
  {
    id: "VH004",
    make: "Ford",
    model: "E-Transit",
    type: "EV",
    status: "active",
    fuelPct: null,
    socPct: 91,
    speed: 0,
    driver: "Unassigned",
    lat: 12.99,
    lng: 77.62,
  },
];

const alerts = [];

// ─────────────────────────────────────────────
// VEHICLE SIMULATOR
// Mimics real telematics data coming from vehicles.
// Runs every 3 seconds and updates vehicle state.
// ─────────────────────────────────────────────
function simulateVehicles() {
  vehicles.forEach((v) => {
    // Active vehicles move and consume energy
    if (v.status === "active") {
      // Random speed between 20-80 kmh
      v.speed = Math.floor(Math.random() * 60) + 20;

      // Drain fuel or battery
      if (v.type === "ICE" && v.fuelPct !== null) {
        v.fuelPct = Math.max(0, +(v.fuelPct - Math.random() * 0.3).toFixed(1));
      }
      if (v.type === "EV" && v.socPct !== null) {
        v.socPct = Math.max(0, +(v.socPct - Math.random() * 0.2).toFixed(1));
      }

      // Simulate small GPS movement
      v.lat += (Math.random() - 0.5) * 0.001;
      v.lng += (Math.random() - 0.5) * 0.001;
    }

    // Charging vehicles gain battery
    if (v.status === "charging" && v.socPct !== null) {
      v.socPct = Math.min(100, +(v.socPct + Math.random() * 0.5).toFixed(1));
      v.speed = 0;
      // Stop charging at 100%
      if (v.socPct >= 100) {
        v.status = "active";
        fireAlert(
          v.id,
          "charge_complete",
          `${v.id} fully charged — ready to deploy`,
          "info",
        );
      }
    }

    // Fire alerts on low energy
    if (v.type === "ICE" && v.fuelPct !== null && v.fuelPct < 20) {
      fireAlert(
        v.id,
        "fuel_low",
        `${v.id} fuel critical — ${v.fuelPct}% remaining`,
        "critical",
      );
    }
    if (v.type === "EV" && v.socPct !== null && v.socPct < 20) {
      fireAlert(
        v.id,
        "battery_low",
        `${v.id} battery critical — ${v.socPct}% remaining`,
        "critical",
      );
    }
  });

  // Broadcast updated fleet state to ALL connected clients
  io.emit("fleet_update", { vehicles, timestamp: new Date().toISOString() });
}

// Fire an alert — deduplicated by vehicleId + type
function fireAlert(vehicleId, type, message, severity) {
  const exists = alerts.find(
    (a) => a.vehicleId === vehicleId && a.type === type && !a.resolved,
  );
  if (exists) return;
  const alert = {
    id: Date.now(),
    vehicleId,
    type,
    message,
    severity,
    resolved: false,
    createdAt: new Date().toISOString(),
  };
  alerts.push(alert);
  // Broadcast alert to all clients
  io.emit("new_alert", alert);
  console.log(`⚠ Alert: ${message}`);
}

// ─────────────────────────────────────────────
// SOCKET.IO — CONNECTION HANDLING
// ─────────────────────────────────────────────
let connectedClients = 0;

io.on("connection", (socket) => {
  connectedClients++;
  console.log(`\n✓ Client connected: ${socket.id} (${connectedClients} total)`);

  // Send current fleet state immediately on connect
  socket.emit("fleet_update", {
    vehicles,
    timestamp: new Date().toISOString(),
  });

  // Send existing unresolved alerts
  const unresolved = alerts.filter((a) => !a.resolved);
  if (unresolved.length > 0) {
    socket.emit("existing_alerts", unresolved);
  }

  // Broadcast updated client count to everyone
  io.emit("client_count", connectedClients);

  // Handle alert resolution from client
  socket.on("resolve_alert", (alertId) => {
    const alert = alerts.find((a) => a.id === alertId);
    if (alert) {
      alert.resolved = true;
      io.emit("alert_resolved", alertId);
      console.log(`✓ Alert resolved: ${alertId}`);
    }
  });

  // Handle manual status change from client
  socket.on("set_status", ({ vehicleId, status }) => {
    const vehicle = vehicles.find((v) => v.id === vehicleId);
    if (vehicle) {
      vehicle.status = status;
      vehicle.speed = 0;
      io.emit("fleet_update", {
        vehicles,
        timestamp: new Date().toISOString(),
      });
      console.log(`✓ ${vehicleId} status set to ${status}`);
    }
  });

  socket.on("disconnect", () => {
    connectedClients--;
    io.emit("client_count", connectedClients);
    console.log(`✗ Client disconnected (${connectedClients} total)`);
  });
});

// ─────────────────────────────────────────────
// START SIMULATOR + SERVER
// ─────────────────────────────────────────────
const SIMULATOR_INTERVAL = 3000; // every 3 seconds
setInterval(simulateVehicles, SIMULATOR_INTERVAL);

const PORT = process.env.PORT || 3003;
server.listen(PORT, () => {
  console.log(`\n✓ FleetLive running at http://localhost:${PORT}`);
  console.log(`  WebSocket server active`);
  console.log(`  Simulator firing every ${SIMULATOR_INTERVAL / 1000}s\n`);
});

# Redline Evac

**Redline Evac** is a top-down, real-time tactical outbreak strategy and civilian evacuation game built on HTML5 Canvas. During the **Prep Phase**, you fortify bridges, position defenses, and establish Safe Zones across a procedurally generated city before triggering the **Real-Time Outbreak**—holding back escalating infected hordes with ground firepower, paratroopers, and air/naval support while **Medevac Helicopters** and **Rescue Boats** extract civilians to safety.

---

## Screenshots

| Main Menu & Biome Selector | Archipelago Bridge Defense & Endless Wave |
| :---: | :---: |
| ![Main Menu & Biome Selector](docs/screenshots/main-menu.png) | ![Archipelago Bridge Defense & Endless Wave](docs/screenshots/gameplay-archipelago.png) |
| **AC-130, Gunship, Gunboat & Paratrooper Drops** | **Harbor Docks / Coastal Beach Waterfront Evac** |
| ![AC-130, Gunship, Gunboat & Paratrooper Drops](docs/screenshots/air-naval-support.png) | ![Harbor Docks / Coastal Beach Waterfront Evac](docs/screenshots/harbor-beach.png) |

---

## Key Features

- **4 Procedural Biomes:**
  - **River City:** Classic urban grid split by a central river and highway bridges.
  - **Harbor Docks:** Industrial waterfront with shipping container lanes and concrete piers over water.
  - **Coastal Beach:** Shoreline terrain featuring `0.65×` sand movement slowdown with clear lines of sight.
  - **Archipelago:** Multi-island layout connected by destructible bridges and uncapped flow-field rerouting.
  - *(Also includes **Old Quarter** and **Island Bridges** map presets in the selector.)*
- **Game Modes:**
  - **Campaign Mode:** Contain a full-scale outbreak and evacuate as many civilians as possible to earn a rank (`Ruby`, `Gold`, `Silver`, `Bronze`, or `Failed`).
  - **Endless Survival Mode:** Escalating overlapping waves featuring **Walkers** (`1.25×` civilian speed), fast **Sprinters** (`1.7×` speed), and tanky **Brutes** (`600 HP`, heavy siege damage), complete with incoming refugee groups and wave tracking (`Wave Reached` / `Waves Survived`).
- **Tactical Arsenal:**
  - **Ground Defenses (destructible with health bars, Repair & 50% Sell):**
    - **Sniper Squad** (`$160`, `80 HP`) — Long-range instant-kill shots, blocked by buildings.
    - **Auto-Turret** (`$130`, `120 HP`) — Rapid-fire choke-point suppression.
    - **Mortar Squad** (`$240`, `90 HP`) — AoE shells over buildings with a minimum-range dead zone and friendly-fire risk.
    - **Safe Zone** (`$140`, `260 HP`) — Attracts and shelters civilians; automatically flagged as **Waterfront** when near water.
    - **Road Gate** (`$75`, `280 HP`) — Snaps across roads and bridges with a front-row attacker cap (max 5 zombies dealing damage at once).
    - **Demolish Bridge** (`$340`) — 2-second demolition charge that permanently severs a bridge into impassable water (with an isolation warning).
  - **Mobile Rescue Squads (Active Outbreak only):**
    - **Standard Paras** (`$180`, `10s` cooldown) — Olive twin-rotor transport helicopter fast-ropes **4 green troopers** (`+18%` rally speed aura).
    - **Elite Paras** (`$380`, `45s` cooldown) — 4-engine C-130 cargo plane drops **8 gold-trimmed troopers** by parachute with higher HP/speed/damage and a wider `+20%` rally aura.
    - Squads use anchor-only walkable pathfinding, dynamic corridor compression, automatic stuck recovery, and multi-squad civilian cluster splitting.
  - **Air & Naval Support (Active Outbreak only):**
    - **Airstrike Bomber** (`$220`, drag line) — Carpet-bombs along a strike line (high collateral risk).
    - **Napalm Wall** (`$190`, drag line) — Ignites a `12s` burning barrier across streets and parks.
    - **Attack Gunship** (`$260`, `24s` loiter) — Free-roaming hunter-killer helicopter; click map to redirect.
    - **AC-130 Gunship** (`$450`, `20s` orbit) — High-altitude map-wide orbit with 25mm autocannon and 105mm howitzer.
    - **Patrol Gunboat** (`$280`, `45s` loiter) — Free-roaming waterborne gunboat navigating around intact bridges; click reachable water to redirect.
- **Evacuation Economy:**
  - Safe Zones dispatch **Medevac Helicopters** (`20` capacity) or **Waterfront Rescue Boats** (`35` capacity) for inland and coastal evacuations.
  - Additive extraction payouts reward **`+$12` per evacuated civilian**, plus **`+$50`** (full Medevac) or **`+$85`** (full Rescue Boat) departure bonuses—stacking on top of zombie kill bounties and wave stipends.
- **Sandbox / Cheats Menu:**
  - Live toggles available from both the Main Menu and Pause Menu (`localStorage`-persisted): **Infinite Money**, **No Cooldown**, and **Infinite Unit/Gate Health**.
  - Displays a `CHEATS ON` indicator in the HUD and summary screen whenever any cheat was active during the run.

---

## Controls & Hotkeys

| Input | Action |
| :--- | :--- |
| `1` | Toggle **Sniper Squad** |
| `2` | Toggle **Auto-Turret** |
| `3` | Toggle **Mortar Squad** |
| `4` | Toggle **Standard Paras** (Chopper fast-rope) |
| `R` | Toggle **Elite Paras** (C-130 paradrop) |
| `5` | Toggle **Safe Zone** |
| `6` | Toggle **Road Gate** |
| `7` | Toggle **Demolish Bridge** |
| `8` | Toggle **Airstrike Bomber** (click & drag line) |
| `9` | Toggle **Napalm Wall** (click & drag line) |
| `0` | Toggle **Attack Gunship** |
| `Q` (or `-`) | Toggle **AC-130 Gunship** |
| `E` | Toggle **Patrol Gunboat** |
| `Space` | Pause / resume simulation during Active Outbreak |
| `ESC` | Cancel active tool / deselect unit / toggle Pause Menu |
| `F` | Toggle browser fullscreen |
| `C` | Reset camera zoom & center on map |
| `Delete` / `Backspace` | Sell selected structure (50% refund) |
| `W` `A` `S` `D` / Arrow Keys | Pan camera |
| Left-drag / Middle-drag | Pan camera (when no placement tool is active) |
| Scroll Wheel | Zoom camera in / out |
| Right-Click | Cancel active placement tool |

---

## Tech Stack & How to Run Locally

- **Frontend & Engine:** React 19, TypeScript, Vite 8, HTML5 Canvas 2D (custom simulation engine, `Uint8Array` terrain grid, BFS flow fields, `Int32Array` spatial hash grid)
- **Styling & Icons:** Tailwind CSS v4, `lucide-react`
- **Audio:** Zero-asset procedural Web Audio API synthesizer (`src/game/audio.ts`)

### Run Locally

```bash
npm install
npm run dev
```

The dev server starts on `http://localhost:3000`.

### Other Scripts

```bash
npm run build     # Production build to dist/
npm run preview   # Preview the production build locally
npm run lint      # TypeScript type-check (tsc --noEmit)
```

---

*Built iteratively with Google AI Studio.*

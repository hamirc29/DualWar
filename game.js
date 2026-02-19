/**
 * DuelWar Game Engine
 */

class Game {
    constructor() {
        this.canvas = document.getElementById('gameCanvas');
        this.ctx = this.canvas.getContext('2d');
        this.players = {}; // peerId -> player object
        this.projectiles = []; // Legacy field, will be purged in Phase 3/4
        this.items = [];
        this.localPlayerId = null;
        this.gameState = 'MENU'; // MENU, LOBBY, PLAYING

        // Spectral Tag Constants
        this.flashlight = {
            range: 300,
            angle: Math.PI / 4, // 45 degrees
            batteryDrain: 0.2, // % per frame
            batteryRegen: 0.1
        };

        this.sanityMax = 100;
        this.batteryMax = 100;

        this.flare = {
            duration: 5000,
            range: 400
        };
        this.activeFlares = []; // [{x, y, endTime}]
        this.hallucinations = []; // [{x, y, endTime}]
        this.shrines = []; // [{x, y, active, progress}]
        this.noiseRipples = []; // [{x, y, radius, alpha, color}]
        this.glintBot = null; // {x, y, angle, state, targetId, lastActionTime}
        this.stats = {
            shardsDelivered: 0,
            sanityDrained: 0,
            startTime: 0
        };

        // Environment
        this.walls = [];
        this.generateObstacles();

        // Audio
        this.audioCtx = null;
        this.heartbeatOsc = null;
        this.heartbeatGain = null;

        this.setupEventListeners();
        this.resize();
        window.addEventListener('resize', () => this.resize());

        this.loop();
    }

    startAudio() {
        if (this.audioCtx) return;
        this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();

        // Setup heartbeat nodes
        this.heartbeatGain = this.audioCtx.createGain();
        this.heartbeatGain.gain.value = 0;
        this.panner = this.audioCtx.createPanner();
        this.panner.panningModel = 'HRTF';

        this.heartbeatGain.connect(this.panner);
        this.panner.connect(this.audioCtx.destination);

        this.playHeartbeat();
    }

    playHeartbeat() {
        const playStroke = () => {
            if (!this.audioCtx || this.gameState !== 'PLAYING') {
                setTimeout(playStroke, 1000);
                return;
            }

            const osc = this.audioCtx.createOscillator();
            const gain = this.audioCtx.createGain();

            osc.type = 'sine';
            osc.frequency.setValueAtTime(60, this.audioCtx.currentTime);
            osc.frequency.exponentialRampToValueAtTime(30, this.audioCtx.currentTime + 0.1);

            gain.gain.setValueAtTime(this.heartbeatGain.gain.value, this.audioCtx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, this.audioCtx.currentTime + 0.1);

            osc.connect(gain);
            gain.connect(this.panner);

            osc.start();
            osc.stop(this.audioCtx.currentTime + 0.1);

            // Frequency of beats depends on proximity
            const glint = Object.values(this.players).find(p => p.role === 'GLINT');
            const lp = this.players[this.localPlayerId];
            let delay = 1000;
            if (glint && lp) {
                const dist = Math.hypot(lp.x - glint.x, lp.y - glint.y);
                delay = Math.max(200, Math.min(1000, dist * 2));
            }

            setTimeout(playStroke, delay);
        };
        playStroke();
    }

    setupEventListeners() {
        const hostBtn = document.getElementById('host-btn');
        const joinBtn = document.getElementById('join-btn');
        const joinInput = document.getElementById('join-code');
        const startBtn = document.getElementById('start-game-btn');
        const howToBtn = document.getElementById('how-to-btn');
        const backToMenuBtn = document.getElementById('back-to-menu-btn');
        const instructionsOverlay = document.getElementById('instructions-overlay');
        const menuOverlay = document.getElementById('menu-overlay');

        hostBtn.addEventListener('click', () => { this.hostGame(); this.startAudio(); });
        joinBtn.addEventListener('click', () => { this.joinGame(joinInput.value); this.startAudio(); });
        startBtn.addEventListener('click', () => this.startGame());

        howToBtn.addEventListener('click', () => {
            menuOverlay.classList.add('hidden');
            instructionsOverlay.classList.remove('hidden');
        });

        backToMenuBtn.addEventListener('click', () => {
            instructionsOverlay.classList.add('hidden');
            menuOverlay.classList.remove('hidden');
        });
    }

    resize() {
        this.canvas.width = window.innerWidth;
        this.canvas.height = window.innerHeight;
    }

    async hostGame() {
        try {
            const id = await window.network.host();
            this.localPlayerId = id;
            document.getElementById('room-code-display').innerText = id;
            document.getElementById('menu-overlay').classList.add('hidden');
            document.getElementById('lobby-overlay').classList.remove('hidden');
            document.getElementById('start-game-btn').classList.remove('hidden');
            document.getElementById('waiting-msg').classList.add('hidden');
            this.gameState = 'LOBBY';

            console.log('Hosting game with ID:', id);
            this.players[id] = { id, name: 'Host (You)', color: '#ff3e3e', isLocal: true };
            this.updatePlayerList();

            window.network.onDataReceived = (peerId, data) => {
                console.log('Host received:', data, 'from', peerId);
                if (data.type === 'JOIN_REQUEST') {
                    this.players[peerId] = { id: peerId, name: data.name, color: '#00f2ff', isLocal: false };
                    this.updatePlayerList();
                    // Sync the new player with existing players list
                    window.network.broadcast({
                        type: 'PLAYER_LIST',
                        players: Object.values(this.players).map(p => ({ id: p.id, name: p.name, color: p.color }))
                    });
                }
            };

            window.network.onPlayerLeft = (peerId) => {
                delete this.players[peerId];
                this.updatePlayerList();
                window.network.broadcast({
                    type: 'PLAYER_LIST',
                    players: Object.values(this.players).map(p => ({ id: p.id, name: p.name, color: p.color }))
                });
            };
        } catch (err) {
            alert('Failed to host: ' + err);
        }
    }

    async joinGame(hostId) {
        if (!hostId) return alert('Enter a room code!');
        hostId = hostId.trim().toUpperCase();
        console.log('Attempting to join host:', hostId);
        try {
            await window.network.join(hostId);
            this.localPlayerId = window.network.myPeerId;
            console.log('Joined with my ID:', this.localPlayerId);
            document.getElementById('room-code-display').innerText = hostId;
            document.getElementById('menu-overlay').classList.add('hidden');
            document.getElementById('lobby-overlay').classList.remove('hidden');
            document.getElementById('start-game-btn').classList.add('hidden');
            document.getElementById('waiting-msg').classList.remove('hidden');
            this.gameState = 'LOBBY';

            this.players[this.localPlayerId] = { id: this.localPlayerId, name: 'You', color: '#00f2ff', isLocal: true };

            window.network.onDataReceived = (peerId, data) => {
                console.log('Guest received:', data, 'from', peerId);
                if (data.type === 'PLAYER_LIST') {
                    this.players = {};
                    data.players.forEach(p => {
                        this.players[p.id] = { ...p, isLocal: p.id === this.localPlayerId };
                    });
                    this.updatePlayerList();
                }
                if (data.type === 'GAME_START') {
                    console.log('Game starting from host signal');
                    this.transitionToGame();
                }
            };
        } catch (err) {
            console.error('Join Error:', err);
            alert('Failed to join: ' + err);
        }
    }

    updatePlayerList() {
        const list = document.getElementById('player-list');
        list.innerHTML = '';
        Object.values(this.players).forEach(p => {
            const li = document.createElement('li');
            li.innerText = p.name;
            list.appendChild(li);
        });
    }

    startGame() {
        if (!window.network.isHost) return;
        console.log('Starting game, broadcasting to', Object.keys(window.network.connections).length, 'peers');
        window.network.broadcast({ type: 'GAME_START' });
        this.transitionToGame();
    }

    transitionToGame() {
        document.getElementById('lobby-overlay').classList.add('hidden');
        document.getElementById('hud').classList.remove('hidden');
        this.gameState = 'PLAYING';
        this.beaconProgress = 0;
        this.stats = {
            shardsDelivered: 0,
            sanityDrained: 0,
            startTime: Date.now()
        };

        if (window.network.isHost) {
            const playerIds = Object.keys(this.players);
            const glintId = playerIds[Math.floor(Math.random() * playerIds.length)];

            Object.values(this.players).forEach(p => {
                p.x = Math.random() * (this.canvas.width - 100) + 50;
                p.y = Math.random() * (this.canvas.height - 100) + 50;
                p.sanity = this.sanityMax;
                p.battery = this.batteryMax;
                p.role = p.id === glintId ? 'GLINT' : 'SENTINEL';
                p.color = p.role === 'GLINT' ? '#ff004c' : '#00f2ff';
                p.shards = 0;
                p.lastAbilityTime = 0;
            });

            // If only one player or no one is GLINT, spawn AI Bot
            const hasHumanGlint = Object.values(this.players).some(p => p.role === 'GLINT');
            if (!hasHumanGlint) {
                this.glintBot = {
                    x: this.canvas.width / 2,
                    y: this.canvas.height / 2,
                    angle: 0,
                    state: 'PATROL',
                    targetId: null,
                    lastActionTime: 0,
                    sanity: this.sanityMax,
                    color: '#ff004c',
                    role: 'GLINT'
                };
            }

            window.network.broadcast({ type: 'SYNC_ALL_PLAYERS', players: this.players });

            this.generateShrines();

            // Initial items spawn
            for (let i = 0; i < 5; i++) this.spawnItem();
            this.itemSpawnInterval = setInterval(() => this.spawnItem(), 10000);
        }

        this.setupInput();

        // Update data handler for gameplay
        window.network.onDataReceived = (peerId, data) => {
            if (data.type === 'SYNC_ALL_PLAYERS') {
                Object.keys(data.players).forEach(id => {
                    if (this.players[id]) {
                        const p = data.players[id];
                        this.players[id] = { ...this.players[id], ...p };
                    }
                });
            }
            if (data.type === 'POS_UPDATE') {
                if (this.players[peerId]) {
                    this.players[peerId].x = data.x;
                    this.players[peerId].y = data.y;
                    this.players[peerId].angle = data.angle;
                    this.players[peerId].battery = data.battery;
                    this.players[peerId].sanity = data.sanity;
                }
            }
            if (data.type === 'BEACON_UPDATE') {
                this.beaconProgress = data.progress;
                document.getElementById('beacon-progress').innerText = `Beacon: ${this.beaconProgress}%`;
                if (this.beaconProgress >= 100) this.endGame('SENTINELS');
            }
            if (data.type === 'SYNC_ITEMS') {
                this.items = data.items;
            }
            if (data.type === 'ITEM_PICKUP') {
                this.handlePickup(data.itemId, data.playerId);
            }
            if (data.type === 'ABILITY_FLARE') {
                this.activeFlares.push({ x: data.x, y: data.y, endTime: Date.now() + this.flare.duration });
            }
            if (data.type === 'ABILITY_LEAP') {
                if (this.players[peerId]) {
                    this.players[peerId].x = data.x;
                    this.players[peerId].y = data.y;
                }
            }
            if (data.type === 'SHRINE_UPDATE') {
                this.shrines = data.shrines;
            }
            if (data.type === 'BOT_UPDATE') {
                this.glintBot = data.bot;
            }
            if (data.type === 'NOISE_EVENT') {
                this.noiseRipples.push({
                    x: data.x, y: data.y, radius: 0, alpha: 1, color: '#00f2ff'
                });
            }
            if (data.type === 'GHOST_ABILITY') {
                if (data.abilityType === 'SOUND_LURE') {
                    this.noiseRipples.push({ x: data.x, y: data.y, radius: 0, alpha: 1, color: '#fff' });
                }
                if (data.abilityType === 'LIGHT_FLICKER') {
                    this.flickerLights();
                }
            }
        };
    }

    setupInput() {
        this.keys = {};
        window.addEventListener('keydown', (e) => {
            this.keys[e.code] = true;
            if (e.code === 'ShiftLeft') this.isSprinting = true;
        });
        window.addEventListener('keyup', (e) => {
            this.keys[e.code] = false;
            if (e.code === 'ShiftLeft') this.isSprinting = false;
        });
        window.addEventListener('mousemove', (e) => {
            this.mouseX = e.clientX;
            this.mouseY = e.clientY;
        });
        window.addEventListener('mousedown', () => this.isShooting = true);
        window.addEventListener('mouseup', () => this.isShooting = false);
    }

    generateShrines() {
        const padding = 200;
        this.shrines = [
            { x: padding, y: padding, active: false, progress: 0 },
            { x: this.canvas.width - padding, y: padding, active: false, progress: 0 },
            { x: this.canvas.width / 2, y: this.canvas.height - padding, active: false, progress: 0 }
        ];
        window.network.broadcast({ type: 'SHRINE_UPDATE', shrines: this.shrines });
    }

    generateObstacles() {
        // Simple procedural obstacles
        const wallCount = 8;
        for (let i = 0; i < wallCount; i++) {
            const isHorizontal = Math.random() > 0.5;
            const w = isHorizontal ? 200 : 40;
            const h = isHorizontal ? 40 : 200;
            this.walls.push({
                x: Math.random() * (this.canvas.width - 400) + 200,
                y: Math.random() * (this.canvas.height - 400) + 200,
                w, h
            });
        }
    }

    checkWallCollision(x, y, radius = 15) {
        for (const wall of this.walls) {
            const closestX = Math.max(wall.x, Math.min(x, wall.x + wall.w));
            const closestY = Math.max(wall.y, Math.min(y, wall.y + wall.h));
            const distance = Math.hypot(x - closestX, y - closestY);
            if (distance < radius) return true;
        }
        return false;
    }

    spawnItem() {
        if (!window.network.isHost) return;
        const item = {
            id: Math.random().toString(36).substr(2, 9),
            x: Math.random() * (this.canvas.width - 100) + 50,
            y: Math.random() * (this.canvas.height - 100) + 50,
            type: 'SHARD',
            color: '#00f2ff'
        };
        this.items.push(item);
        window.network.broadcast({ type: 'SYNC_ITEMS', items: this.items });
    }

    handlePickup(itemId, playerId) {
        const itemIdx = this.items.findIndex(i => i.id === itemId);
        if (itemIdx === -1) return;
        const item = this.items[itemIdx];
        const player = this.players[playerId];

        if (player && player.role === 'SENTINEL') {
            player.shards = (player.shards || 0) + 1;
            if (player.isLocal) {
                document.getElementById('shard-count').innerText = `Shards: ${player.shards}/5`;
            }
        }

        this.items.splice(itemIdx, 1);
        if (window.network.isHost) {
            window.network.broadcast({ type: 'SYNC_ITEMS', items: this.items });
        }
    }

    checkBeacon(lp) {
        const shrinesActive = this.shrines.every(s => s.active);
        if (!shrinesActive) {
            // Update HUD slightly to show ritual is blocked
            document.getElementById('beacon-progress').innerText = `BEACON LOCKED: ACTIVATE SHRINES`;
            return;
        }

        const beaconX = this.canvas.width / 2;
        const beaconY = this.canvas.height / 2;
        const dist = Math.hypot(lp.x - beaconX, lp.y - beaconY);

        if (dist < 100 && lp.shards > 0) {
            this.stats.shardsDelivered += lp.shards;
            this.beaconProgress = (this.beaconProgress || 0) + lp.shards * 20;
            lp.shards = 0;
            document.getElementById('shard-count').innerText = `Shards: 0/5`;
            document.getElementById('beacon-progress').innerText = `Beacon: ${this.beaconProgress}%`;

            window.network.broadcast({
                type: 'BEACON_UPDATE',
                progress: this.beaconProgress
            });

            if (this.beaconProgress >= 100) {
                this.endGame('SENTINELS');
            }
        }
    }

    checkShrines(lp) {
        let changed = false;
        this.shrines.forEach(s => {
            if (s.active) return;
            const dist = Math.hypot(lp.x - s.x, lp.y - s.y);
            if (dist < 80) {
                s.progress += 0.5;
                if (s.progress >= 100) {
                    s.progress = 100;
                    s.active = true;
                }
                changed = true;
            }
        });
        if (changed) {
            window.network.broadcast({ type: 'SHRINE_UPDATE', shrines: this.shrines });
        }
    }

    checkTagging(lp) {
        if (lp.role !== 'GLINT') return;

        Object.values(this.players).forEach(p => {
            if (p.role === 'SENTINEL' && p.sanity > 0) {
                const dist = Math.hypot(lp.x - p.x, lp.y - p.y);
                if (dist < 40) {
                    p.sanity -= 0.5; // Constant drain on touch
                    this.stats.sanityDrained += 0.5;
                    if (p.sanity <= 0) {
                        p.sanity = 0;
                        this.handleKill(lp.id, p.id);
                        this.checkWinConditions();
                    }
                    window.network.broadcast({
                        type: 'POS_UPDATE',
                        x: p.x, y: p.y, angle: p.angle, battery: p.battery, sanity: p.sanity
                    });
                }
            }
        });
    }

    checkWinConditions() {
        if (!window.network.isHost) return;

        const sentinelsAlive = Object.values(this.players).filter(p => p.role === 'SENTINEL' && p.sanity > 0);
        if (sentinelsAlive.length === 0) {
            this.endGame('GLINT');
        }
    }

    endGame(winner) {
        this.gameState = 'ENDED';
        this.showReport(winner);
    }

    showReport(winner) {
        const duration = Math.floor((Date.now() - this.stats.startTime) / 1000);
        const reportOverlay = document.getElementById('report-overlay');
        const reportTitle = document.getElementById('report-title');
        const reportStats = document.getElementById('report-stats');

        reportOverlay.classList.remove('hidden');
        reportTitle.innerText = winner === 'GLINT' ? 'RITUAL CONSUMED' : 'RITUAL COMPLETE';
        reportTitle.style.color = winner === 'GLINT' ? 'var(--primary)' : 'var(--secondary)';

        reportStats.innerHTML = `
            <div class="stat-item"><span>TIME SURVIVED</span> <span>${duration}s</span></div>
            <div class="stat-item"><span>SHARDS DELIVERED</span> <span>${this.stats.shardsDelivered}</span></div>
            <div class="stat-item"><span>SANITY DRAINED</span> <span>${Math.floor(this.stats.sanityDrained)}</span></div>
        `;
    }

    handleKill(killerId, victimId) {
        const victim = this.players[victimId];
        if (victim) {
            victim.sanity = 0;
            victim.isGhost = true;
            victim.ghostEnergy = 0;
        }

        const feed = document.getElementById('kill-feed');
        const entry = document.createElement('div');
        entry.style.color = '#ff004c';
        entry.innerText = `A Sentinel has been consumed`;
        feed.appendChild(entry);
        setTimeout(() => entry.remove(), 5000);
    }

    loop() {
        this.update();
        this.draw();
        requestAnimationFrame(() => this.loop());
    }

    handleLeap(lp) {
        const now = Date.now();
        if (now - (lp.lastAbilityTime || 0) < 3000) return;

        const leapDist = 150;
        const targetX = lp.x + Math.cos(lp.angle) * leapDist;
        const targetY = lp.y + Math.sin(lp.angle) * leapDist;

        if (!this.checkWallCollision(targetX, targetY)) {
            lp.x = targetX;
            lp.y = targetY;
            lp.lastAbilityTime = now;
            window.network.broadcast({ type: 'ABILITY_LEAP', x: lp.x, y: lp.y });
        }
    }

    handleFlare(lp) {
        const now = Date.now();
        if (now - (lp.lastAbilityTime || 0) < 10000) return;

        lp.lastAbilityTime = now;
        const f = { x: lp.x, y: lp.y, endTime: Date.now() + this.flare.duration };
        this.activeFlares.push(f);
        window.network.broadcast({ type: 'ABILITY_FLARE', x: f.x, y: f.y });
    }

    updateAI() {
        const bot = this.glintBot;
        if (!bot) return;

        const targets = Object.values(this.players).filter(p => p.role === 'SENTINEL' && p.sanity > 0);

        if (targets.length === 0) {
            bot.state = 'PATROL';
            bot.targetId = null;
        } else {
            // Find nearest target
            let nearestTarget = null;
            let minDist = Infinity;
            targets.forEach(t => {
                const d = Math.hypot(bot.x - t.x, bot.y - t.y);
                if (d < minDist) { minDist = d; nearestTarget = t; }
            });

            if (minDist < 400) {
                bot.state = 'ATTACK';
                bot.targetId = nearestTarget.id;
            } else {
                bot.state = 'PATROL';
                bot.targetId = null;
            }

            // Movement Logic
            if (bot.state === 'ATTACK' && nearestTarget) {
                const angle = Math.atan2(nearestTarget.y - bot.y, nearestTarget.x - bot.x);
                bot.angle = angle;
                const nextX = bot.x + Math.cos(angle) * 3.5; // Bot speed
                const nextY = bot.y + Math.sin(angle) * 3.5;

                if (!this.checkWallCollision(nextX, nextY)) {
                    bot.x = nextX;
                    bot.y = nextY;
                }
            } else {
                // Random patrol movement
                if (!bot.angle) bot.angle = Math.random() * Math.PI * 2;
                bot.angle += (Math.random() - 0.5) * 0.1;
                const nextX = bot.x + Math.cos(bot.angle) * 2;
                const nextY = bot.y + Math.sin(bot.angle) * 2;

                if (!this.checkWallCollision(nextX, nextY) && nextX > 0 && nextX < this.canvas.width && nextY > 0 && nextY < this.canvas.height) {
                    bot.x = nextX;
                    bot.y = nextY;
                } else {
                    bot.angle = Math.random() * Math.PI * 2;
                }
            }

            // Bot Tagging
            targets.forEach(p => {
                const d = Math.hypot(bot.x - p.x, bot.y - p.y);
                if (d < 40) {
                    p.sanity -= 0.5;
                    if (p.sanity <= 0) {
                        p.sanity = 0;
                        this.handleKill('BOT', p.id);
                    }
                    window.network.broadcast({
                        type: 'POS_UPDATE',
                        playerId: p.id, x: p.x, y: p.y, battery: p.battery, sanity: p.sanity
                    });
                }
            });
        }

        window.network.broadcast({ type: 'BOT_UPDATE', bot: this.glintBot });
    }

    update() {
        if (this.gameState !== 'PLAYING') return;

        // Update AI Stalker if Host
        if (window.network.isHost && this.glintBot) {
            this.updateAI();
        }

        const lp = this.players[this.localPlayerId];
        if (!lp || lp.sanity <= 0) return;

        let speed = lp.role === 'GLINT' ? 5 : 4;
        const isSprinting = this.isSprinting && lp.role === 'SENTINEL' && lp.battery > 0;
        if (isSprinting) speed *= 1.5;

        const oldX = lp.x;
        const oldY = lp.y;

        let moved = false;
        if (this.keys['KeyW']) { lp.y -= speed; moved = true; }
        if (this.keys['KeyS']) { lp.y += speed; moved = true; }
        if (this.checkWallCollision(lp.x, lp.y)) lp.y = oldY;

        if (this.keys['KeyA']) { lp.x -= speed; moved = true; }
        if (this.keys['KeyD']) { lp.x += speed; moved = true; }
        if (this.checkWallCollision(lp.x, lp.y)) lp.x = oldX;

        // Noise Ripple Logic
        if (lp.role === 'SENTINEL' && moved) {
            const chance = isSprinting ? 0.1 : 0.02;
            if (Math.random() < chance) {
                window.network.broadcast({ type: 'NOISE_EVENT', x: lp.x, y: lp.y });
            }
        }

        // Update angle based on mouse (Flashlight direction)
        const angle = Math.atan2(this.mouseY - lp.y, this.mouseX - lp.x);
        lp.angle = angle;

        // Flashlight Battery Logic
        if (lp.role === 'SENTINEL') {
            const batteryDrain = isSprinting ? this.flashlight.batteryDrain * 2 : this.flashlight.batteryDrain;
            if (this.isShooting && lp.battery > 0) {
                lp.battery -= batteryDrain;
                if (lp.battery <= 0) {
                    lp.battery = 0;
                    this.isShooting = false;
                }
            } else {
                lp.battery = Math.min(this.batteryMax, lp.battery + this.flashlight.batteryRegen);
            }
            this.checkBeacon(lp);
            this.checkShrines(lp);
        }

        if (lp.role === 'GLINT') {
            this.checkTagging(lp);
            if (this.keys['Space']) this.handleLeap(lp);
        }

        if (lp.role === 'SENTINEL') {
            if (this.keys['KeyQ']) this.handleFlare(lp);
        }

        // Flares cleanup
        this.activeFlares = this.activeFlares.filter(f => Date.now() < f.endTime);

        // Heartbeat Effect
        if (lp.role === 'SENTINEL' && this.audioCtx) {
            const glint = Object.values(this.players).find(p => p.role === 'GLINT');
            if (glint) {
                const dist = Math.hypot(lp.x - glint.x, lp.y - glint.y);
                if (dist < 400) {
                    document.body.classList.add('heartbeat-shake');
                    // Update Audio
                    this.heartbeatGain.gain.setTargetAtTime(Math.max(0, 1 - dist / 400), this.audioCtx.currentTime, 0.1);
                    this.panner.setPosition(glint.x - lp.x, glint.y - lp.y, -1);
                } else {
                    document.body.classList.remove('heartbeat-shake');
                    this.heartbeatGain.gain.setTargetAtTime(0, this.audioCtx.currentTime, 0.1);
                }
            }
        }

        // Sync position & state
        window.network.broadcast({
            type: 'POS_UPDATE',
            x: lp.x, y: lp.y, angle: lp.angle, battery: lp.battery, sanity: lp.sanity
        });

        // Item collision
        for (let i = this.items.length - 1; i >= 0; i--) {
            const item = this.items[i];
            const dist = Math.hypot(item.x - lp.x, item.y - lp.y);
            if (dist < 30) {
                window.network.broadcast({ type: 'ITEM_PICKUP', itemId: item.id, playerId: this.localPlayerId });
                this.handlePickup(item.id, this.localPlayerId);
            }
        }

        // Update HUD
        document.getElementById('sanity-bar').style.width = lp.sanity + '%';
        if (lp.role === 'SENTINEL') {
            document.getElementById('battery-bar').style.width = lp.battery + '%';
        } else {
            const batteryContainer = document.querySelector('.battery-container');
            if (batteryContainer) batteryContainer.style.display = 'none';
        }

        // Ability Cooldown UI
        const now = Date.now();
        const cooldown = lp.role === 'GLINT' ? 3000 : 10000;
        const timeElapsed = now - (lp.lastAbilityTime || 0);
        const progress = Math.min(100, (timeElapsed / cooldown) * 100);

        let abilityEl = document.getElementById('ability-cooldown');
        if (!abilityEl) {
            abilityEl = document.createElement('div');
            abilityEl.id = 'ability-cooldown';
            abilityEl.className = 'ability-ui';
            document.querySelector('.player-stats').appendChild(abilityEl);
        }

        if (lp.isGhost) {
            abilityEl.innerHTML = `<div class="stat-label">GHOST ENERGY: ${Math.floor(lp.ghostEnergy)}</div>
                                   <div class="stat-label" style="font-size: 0.6rem">1: LURE | 2: FLICKER</div>`;
        } else {
            abilityEl.innerHTML = `<div class="stat-label">${lp.role === 'GLINT' ? 'LEAP (SPACE)' : 'FLARE (Q)'}</div>
                                   <div class="bar-container"><div class="bar" style="width: ${progress}%; background: ${progress === 100 ? '#fff' : '#555'}"></div></div>`;
        }

        // Hallucinations update
        if (lp.role === 'SENTINEL' && lp.sanity < 40 && Math.random() < 0.01 && this.hallucinations.length < 2) {
            const angle = Math.random() * Math.PI * 2;
            const dist = 100 + Math.random() * 200;
            this.hallucinations.push({
                x: lp.x + Math.cos(angle) * dist,
                y: lp.y + Math.sin(angle) * dist,
                endTime: Date.now() + 1000
            });
        }
        this.hallucinations = this.hallucinations.filter(h => Date.now() < h.endTime);

        this.noiseRipples = this.noiseRipples.filter(r => r.alpha > 0);

        // Ghost logic
        if (lp.isGhost) {
            lp.ghostEnergy = Math.min(10, (lp.ghostEnergy || 0) + 0.01);
            if (this.keys['Digit1']) this.handleGhostAbility(lp, 'SOUND_LURE');
            if (this.keys['Digit2']) this.handleGhostAbility(lp, 'LIGHT_FLICKER');
        }
    }

    handleGhostAbility(lp, type) {
        if (lp.ghostEnergy < 5) return;
        const now = Date.now();
        if (now - (lp.lastAbilityTime || 0) < 5000) return;

        lp.ghostEnergy -= 5;
        lp.lastAbilityTime = now;

        if (type === 'SOUND_LURE') {
            window.network.broadcast({ type: 'GHOST_ABILITY', abilityType: 'SOUND_LURE', x: this.mouseX, y: this.mouseY });
            this.noiseRipples.push({ x: this.mouseX, y: this.mouseY, radius: 0, alpha: 1, color: '#fff' });
        }
        if (type === 'LIGHT_FLICKER') {
            window.network.broadcast({ type: 'GHOST_ABILITY', abilityType: 'LIGHT_FLICKER' });
            this.flickerLights();
        }
    }

    flickerLights() {
        this.flashlight.range = 0;
        setTimeout(() => this.flashlight.range = 300, 100);
        setTimeout(() => this.flashlight.range = 0, 300);
        setTimeout(() => this.flashlight.range = 300, 400);
    }

    draw() {
        // Clear main canvas
        this.ctx.fillStyle = '#000';
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

        if (this.gameState === 'PLAYING') {
            const lp = this.players[this.localPlayerId];
            if (!lp) return;

            // 1. Draw "World" (Grid, Items, etc. - visible only in light)
            this.drawGrid();
            this.drawWalls();
            this.drawShrines();
            this.drawBeacon();
            this.drawItems();

            // Draw Bot
            if (this.glintBot) {
                let isVisible = false;
                Object.values(this.players).forEach(s => {
                    if (s.role === 'SENTINEL' && (s.id === this.localPlayerId ? this.isShooting : true)) {
                        if (this.isPointInFlashlight(this.glintBot.x, this.glintBot.y, s)) isVisible = true;
                    }
                });
                if (isVisible) this.drawPlayer(this.glintBot);
            }

            // Noise Ripples (Only for Glint)
            if (lp.role === 'GLINT') {
                this.noiseRipples.forEach(r => {
                    this.ctx.strokeStyle = `rgba(0, 242, 255, ${r.alpha})`;
                    this.ctx.lineWidth = 2;
                    this.ctx.beginPath();
                    this.ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
                    this.ctx.stroke();
                });
            }

            // 2. Draw Players
            Object.values(this.players).forEach(p => {
                if (p.sanity <= 0) return;

                // Determine visibility
                let isVisible = false;
                if (p.id === this.localPlayerId) isVisible = true;
                else if (p.role === 'SENTINEL') isVisible = true; // Sentinels always see each other (small glow)
                else {
                    // Check if Glint is in any Sentinel's flashlight cone
                    Object.values(this.players).forEach(s => {
                        if (s.role === 'SENTINEL' && (s.id === this.localPlayerId ? this.isShooting : true)) {
                            if (this.isPointInFlashlight(p.x, p.y, s)) isVisible = true;
                        }
                    });
                }

                if (isVisible) this.drawPlayer(p);
            });

            // Draw Hallucinations
            this.hallucinations.forEach(h => {
                const lp = this.players[this.localPlayerId];
                if (this.isPointInFlashlight(h.x, h.y, lp)) {
                    this.ctx.save();
                    this.ctx.globalAlpha = 0.3;
                    this.drawPlayer({ x: h.x, y: h.y, color: '#ff004c', name: 'GLINT?', role: 'GLINT' });
                    this.ctx.restore();
                }
            });

            // 3. APPLY DARKNESS OVERLAY
            this.drawDarknessOverlay();
        }
    }

    drawWalls() {
        this.ctx.fillStyle = '#1a1a1a';
        this.ctx.strokeStyle = '#333';
        this.ctx.lineWidth = 2;
        this.walls.forEach(w => {
            this.ctx.fillRect(w.x, w.y, w.w, w.h);
            this.ctx.strokeRect(w.x, w.y, w.w, w.h);
        });
    }

    drawShrines() {
        this.shrines.forEach(s => {
            this.ctx.save();
            this.ctx.translate(s.x, s.y);

            // Outer Ring
            this.ctx.strokeStyle = s.active ? '#00f2ff' : '#444';
            this.ctx.lineWidth = 3;
            this.ctx.beginPath();
            this.ctx.arc(0, 0, 40, 0, Math.PI * 2);
            this.ctx.stroke();

            // Progress Fill
            if (!s.active && s.progress > 0) {
                this.ctx.fillStyle = 'rgba(0, 242, 255, 0.3)';
                this.ctx.beginPath();
                this.ctx.moveTo(0, 0);
                this.ctx.arc(0, 0, 40, -Math.PI / 2, -Math.PI / 2 + (s.progress / 100) * Math.PI * 2);
                this.ctx.fill();
            }

            // Core
            this.ctx.fillStyle = s.active ? '#00f2ff' : '#222';
            this.ctx.shadowBlur = s.active ? 20 : 0;
            this.ctx.shadowColor = '#00f2ff';
            this.ctx.beginPath();
            this.ctx.rect(-15, -15, 30, 30);
            this.ctx.fill();

            this.ctx.restore();
        });
    }

    drawBeacon() {
        const x = this.canvas.width / 2;
        const y = this.canvas.height / 2;

        this.ctx.save();
        this.ctx.translate(x, y);

        // Beacon Glow
        const grad = this.ctx.createRadialGradient(0, 0, 0, 0, 0, 100);
        grad.addColorStop(0, 'rgba(0, 242, 255, 0.2)');
        grad.addColorStop(1, 'rgba(0, 242, 255, 0)');
        this.ctx.fillStyle = grad;
        this.ctx.beginPath();
        this.ctx.arc(0, 0, 100, 0, Math.PI * 2);
        this.ctx.fill();

        // Beacon Core
        this.ctx.strokeStyle = '#00f2ff';
        this.ctx.lineWidth = 2;
        this.ctx.setLineDash([5, 10]);
        this.ctx.rotate(Date.now() / 2000);
        this.ctx.beginPath();
        this.ctx.arc(0, 0, 50, 0, Math.PI * 2);
        this.ctx.stroke();

        this.ctx.restore();
    }

    drawItems() {
        this.items.forEach(item => {
            this.ctx.save();
            this.ctx.translate(item.x, item.y);
            this.ctx.rotate(Date.now() / 500);
            this.ctx.fillStyle = item.color || '#00f2ff';
            this.ctx.shadowBlur = 10;
            this.ctx.shadowColor = item.color || '#00f2ff';
            this.ctx.fillRect(-8, -8, 16, 16);
            this.ctx.restore();
        });
    }

    drawPlayer(p) {
        this.ctx.save();
        this.ctx.translate(p.x, p.y);

        // Draw name tag (Only for Sentinels OR if Glint is revealed)
        this.ctx.fillStyle = 'rgba(255,255,255,0.7)';
        this.ctx.font = '10px Inter';
        this.ctx.textAlign = 'center';
        this.ctx.fillText(p.name, 0, -35);

        this.ctx.rotate(p.angle || 0);

        // Player Body
        this.ctx.shadowBlur = 15;
        this.ctx.shadowColor = p.color;
        this.ctx.fillStyle = p.color;

        // Glitch effect for Glint
        if (p.role === 'GLINT') {
            const offset = (Math.random() - 0.5) * 5;
            this.ctx.shadowColor = '#ff004c';
            this.ctx.fillStyle = Math.random() > 0.8 ? '#fff' : p.color;
            this.ctx.beginPath();
            this.ctx.arc(offset, offset, 15, 0, Math.PI * 2);
            this.ctx.fill();
        } else {
            this.ctx.beginPath();
            this.ctx.arc(0, 0, 15, 0, Math.PI * 2);
            this.ctx.fill();
        }

        // Flashlight indicator for Sentinels
        if (p.role === 'SENTINEL') {
            this.ctx.fillStyle = '#fff';
            this.ctx.fillRect(10, -3, 10, 6);
        }

        this.ctx.restore();
    }

    drawDarknessOverlay() {
        const tempCanvas = document.createElement('canvas');
        tempCanvas.width = this.canvas.width;
        tempCanvas.height = this.canvas.height;
        const tctx = tempCanvas.getContext('2d');

        // Fill with darkness
        tctx.fillStyle = 'rgba(0, 0, 0, 0.95)';
        tctx.fillRect(0, 0, tempCanvas.width, tempCanvas.height);

        // Carve out light cones
        tctx.globalCompositeOperation = 'destination-out';

        Object.values(this.players).forEach(p => {
            if (p.role === 'SENTINEL' && p.sanity > 0) {
                const lightActive = p.id === this.localPlayerId ? this.isShooting : true;

                if (lightActive && (p.battery === undefined || p.battery > 0)) {
                    this.drawFlashlightCone(tctx, p);
                }

                this.drawGlow(tctx, p.x, p.y, 60);
            }
        });

        // Flares
        this.activeFlares.forEach(f => {
            this.drawGlow(tctx, f.x, f.y, this.flare.range);
        });

        this.ctx.drawImage(tempCanvas, 0, 0);
    }

    drawGlow(ctx, x, y, range) {
        const grad = ctx.createRadialGradient(x, y, 0, x, y, range);
        grad.addColorStop(0, 'rgba(255,255,255,1)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, range, 0, Math.PI * 2);
        ctx.fill();
    }

    drawFlashlightCone(ctx, p) {
        ctx.save();
        ctx.translate(p.x, p.y);
        const playerAngle = p.angle || 0;
        ctx.rotate(playerAngle);

        const range = this.flashlight.range;
        const angle = this.flashlight.angle;

        // Enhanced: Clip light with walls (Simple Shadow Mapping)
        ctx.beginPath();
        ctx.moveTo(0, 0);

        // Shoot rays to detect wall collision for shadows
        const rayCount = 40;
        for (let i = 0; i <= rayCount; i++) {
            const rayAngle = -angle / 2 + (i / rayCount) * angle;
            const absoluteAngle = playerAngle + rayAngle;

            let rayDist = range;
            // Check walls for this ray
            for (const wall of this.walls) {
                const wallDist = this.getRayIntersection(p.x, p.y, absoluteAngle, wall);
                if (wallDist !== null) rayDist = Math.min(rayDist, wallDist);
            }

            ctx.lineTo(Math.cos(rayAngle) * rayDist, Math.sin(rayAngle) * rayDist);
        }

        ctx.closePath();

        const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, range);
        grad.addColorStop(0, 'rgba(255,255,255,1)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.restore();
    }

    getRayIntersection(px, py, angle, wall) {
        const dx = Math.cos(angle);
        const dy = Math.sin(angle);

        let minT = Infinity;

        // Check intersection with 4 sides of the wall
        // x = wall.x, x = wall.x + wall.w, y = wall.y, y = wall.y + wall.h

        // Left & Right
        [wall.x, wall.x + wall.w].forEach(wx => {
            const t = (wx - px) / dx;
            if (t > 0) {
                const iy = py + t * dy;
                if (iy >= wall.y && iy <= wall.y + wall.h) minT = Math.min(minT, t);
            }
        });

        // Top & Bottom
        [wall.y, wall.y + wall.h].forEach(wy => {
            const t = (wy - py) / dy;
            if (t > 0) {
                const ix = px + t * dx;
                if (ix >= wall.x && ix <= wall.x + wall.w) minT = Math.min(minT, t);
            }
        });

        return minT === Infinity ? null : minT;
    }

    isPointInFlashlight(x, y, s) {
        const dx = x - s.x;
        const dy = y - s.y;
        const dist = Math.hypot(dx, dy);
        if (dist > this.flashlight.range) return false;

        const angleToPoint = Math.atan2(dy, dx);
        let diff = angleToPoint - (s.angle || 0);
        while (diff < -Math.PI) diff += Math.PI * 2;
        while (diff > Math.PI) diff -= Math.PI * 2;

        return Math.abs(diff) < this.flashlight.angle / 2;
    }

    drawGrid() {
        this.ctx.strokeStyle = 'rgba(0, 242, 255, 0.05)';
        this.ctx.lineWidth = 1;
        const size = 100;
        for (let x = 0; x < this.canvas.width; x += size) {
            this.ctx.beginPath();
            this.ctx.moveTo(x, 0);
            this.ctx.lineTo(x, this.canvas.height);
            this.ctx.stroke();
        }
        for (let y = 0; y < this.canvas.height; y += size) {
            this.ctx.beginPath();
            this.ctx.moveTo(0, y);
            this.ctx.lineTo(this.canvas.width, y);
            this.ctx.stroke();
        }
    }
}

window.game = new Game();

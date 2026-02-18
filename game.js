/**
 * DuelWar Game Engine
 */

class Game {
    constructor() {
        this.canvas = document.getElementById('gameCanvas');
        this.ctx = this.canvas.getContext('2d');
        this.players = {}; // peerId -> player object
        this.projectiles = [];
        this.items = [];
        this.localPlayerId = null;
        this.gameState = 'MENU'; // MENU, LOBBY, PLAYING

        this.weapons = {
            'Pistol': { damage: 10, speed: 10, fireRate: 400, color: '#333', name: 'Pistol' },
            'Rifle': { damage: 20, speed: 15, fireRate: 150, color: '#4a4a4a', name: 'Rifle' },
            'Shotgun': { damage: 15, speed: 8, fireRate: 800, color: '#1a1a1a', name: 'Shotgun', multi: 5 }
        };

        this.setupEventListeners();
        this.resize();
        window.addEventListener('resize', () => this.resize());

        this.loop();
    }

    setupEventListeners() {
        const hostBtn = document.getElementById('host-btn');
        const joinBtn = document.getElementById('join-btn');
        const joinInput = document.getElementById('join-code');
        const startBtn = document.getElementById('start-game-btn');

        hostBtn.addEventListener('click', () => this.hostGame());
        joinBtn.addEventListener('click', () => this.joinGame(joinInput.value));
        startBtn.addEventListener('click', () => this.startGame());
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
        hostId = hostId.trim();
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

        if (window.network.isHost) {
            const weaponKeys = Object.keys(this.weapons);
            Object.values(this.players).forEach(p => {
                p.x = Math.random() * (this.canvas.width - 100) + 50;
                p.y = Math.random() * (this.canvas.height - 100) + 50;
                p.health = 100;
                p.weapon = this.weapons[weaponKeys[Math.floor(Math.random() * weaponKeys.length)]];
            });
            window.network.broadcast({ type: 'SYNC_ALL_PLAYERS', players: this.players });

            // Initial items spawn
            for (let i = 0; i < 10; i++) this.spawnItem();
            this.itemSpawnInterval = setInterval(() => this.spawnItem(), 5000);
        }

        this.setupInput();
        this.lastFireTime = 0;

        // Update data handler for gameplay
        window.network.onDataReceived = (peerId, data) => {
            if (data.type === 'SYNC_ALL_PLAYERS') {
                Object.keys(data.players).forEach(id => {
                    if (this.players[id]) {
                        this.players[id].x = data.players[id].x;
                        this.players[id].y = data.players[id].y;
                        this.players[id].health = data.players[id].health;
                        this.players[id].weapon = data.players[id].weapon;
                    }
                });
            }
            if (data.type === 'POS_UPDATE') {
                if (this.players[peerId]) {
                    this.players[peerId].x = data.x;
                    this.players[peerId].y = data.y;
                    this.players[peerId].angle = data.angle;
                }
            }
            if (data.type === 'SHOOT') {
                this.spawnProjectile(data.x, data.y, data.angle, data.weapon, peerId);
            }
            if (data.type === 'HIT') {
                if (this.players[data.targetId]) {
                    this.players[data.targetId].health -= data.damage;
                    if (this.players[data.targetId].health <= 0) {
                        this.players[data.targetId].health = 0;
                        this.handleKill(peerId, data.targetId);
                    }
                }
            }
            if (data.type === 'SYNC_ITEMS') {
                this.items = data.items;
            }
            if (data.type === 'ITEM_PICKUP') {
                this.handlePickup(data.itemId, data.playerId);
            }
        };
    }

    spawnItem() {
        if (!window.network.isHost) return;
        const itemTypes = [
            { name: 'Health Kit', type: 'HEALTH', val: 30, color: '#ff3e3e' },
            { name: 'Weapon Swap', type: 'WEAPON', color: '#00f2ff' }
        ];
        const type = itemTypes[Math.floor(Math.random() * itemTypes.length)];
        const item = {
            id: Math.random().toString(36).substr(2, 9),
            x: Math.random() * (this.canvas.width - 50) + 25,
            y: Math.random() * (this.canvas.height - 50) + 25,
            ...type
        };
        this.items.push(item);
        window.network.broadcast({ type: 'SYNC_ITEMS', items: this.items });
    }

    handlePickup(itemId, playerId) {
        const itemIdx = this.items.findIndex(i => i.id === itemId);
        if (itemIdx === -1) return;
        const item = this.items[itemIdx];
        const player = this.players[playerId];

        if (player) {
            if (item.type === 'HEALTH') {
                player.health = Math.min(100, player.health + item.val);
            } else if (item.type === 'WEAPON') {
                const weaponKeys = Object.keys(this.weapons);
                player.weapon = this.weapons[weaponKeys[Math.floor(Math.random() * weaponKeys.length)]];
            }
        }

        this.items.splice(itemIdx, 1);
        if (window.network.isHost) {
            window.network.broadcast({ type: 'SYNC_ITEMS', items: this.items });
        }
    }

    setupInput() {
        this.keys = {};
        window.addEventListener('keydown', (e) => this.keys[e.code] = true);
        window.addEventListener('keyup', (e) => this.keys[e.code] = false);
        window.addEventListener('mousemove', (e) => {
            this.mouseX = e.clientX;
            this.mouseY = e.clientY;
        });
        window.addEventListener('mousedown', () => this.isShooting = true);
        window.addEventListener('mouseup', () => this.isShooting = false);
    }

    spawnProjectile(x, y, angle, weapon, ownerId) {
        if (weapon.multi) {
            for (let i = 0; i < weapon.multi; i++) {
                const spread = (Math.random() - 0.5) * 0.3;
                this.projectiles.push({
                    x, y, angle: angle + spread,
                    speed: weapon.speed,
                    damage: weapon.damage,
                    ownerId
                });
            }
        } else {
            this.projectiles.push({
                x, y, angle,
                speed: weapon.speed,
                damage: weapon.damage,
                ownerId
            });
        }
    }

    handleKill(killerId, victimId) {
        const killer = this.players[killerId];
        const victim = this.players[victimId];
        const feed = document.getElementById('kill-feed');
        const entry = document.createElement('div');
        entry.style.color = victimId === this.localPlayerId ? '#ff3e3e' : 'white';
        entry.innerText = `${killer ? killer.name : 'Unknown'} eliminated ${victim ? victim.name : 'Unknown'}`;
        feed.appendChild(entry);
        setTimeout(() => entry.remove(), 5000);
    }

    loop() {
        this.update();
        this.draw();
        requestAnimationFrame(() => this.loop());
    }

    update() {
        if (this.gameState !== 'PLAYING') return;

        const lp = this.players[this.localPlayerId];
        if (!lp || lp.health <= 0) return;

        const speed = 4;
        let moved = false;
        if (this.keys['KeyW']) { lp.y -= speed; moved = true; }
        if (this.keys['KeyS']) { lp.y += speed; moved = true; }
        if (this.keys['KeyA']) { lp.x -= speed; moved = true; }
        if (this.keys['KeyD']) { lp.x += speed; moved = true; }

        // Update angle based on mouse
        const angle = Math.atan2(this.mouseY - lp.y, this.mouseX - lp.x);
        lp.angle = angle;

        // Shooting
        if (this.isShooting && Date.now() - this.lastFireTime > lp.weapon.fireRate) {
            this.lastFireTime = Date.now();
            this.spawnProjectile(lp.x, lp.y, lp.angle, lp.weapon, this.localPlayerId);
            window.network.broadcast({
                type: 'SHOOT',
                x: lp.x, y: lp.y, angle: lp.angle, weapon: lp.weapon
            });
        }

        // Sync position
        window.network.broadcast({
            type: 'POS_UPDATE',
            x: lp.x, y: lp.y, angle: lp.angle
        });

        // Update Projectiles
        for (let i = this.projectiles.length - 1; i >= 0; i--) {
            const p = this.projectiles[i];
            p.x += Math.cos(p.angle) * p.speed;
            p.y += Math.sin(p.angle) * p.speed;

            // Hit detection
            if (p.ownerId !== this.localPlayerId) {
                const dist = Math.hypot(p.x - lp.x, p.y - lp.y);
                if (dist < 20) {
                    this.projectiles.splice(i, 1);
                    lp.health -= p.damage;
                    window.network.broadcast({
                        type: 'HIT',
                        targetId: this.localPlayerId,
                        damage: p.damage
                    });
                    continue;
                }
            }

            // Remove out of bounds
            if (p.x < 0 || p.x > this.canvas.width || p.y < 0 || p.y > this.canvas.height) {
                this.projectiles.splice(i, 1);
            }
        }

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
        document.getElementById('health-bar').style.width = lp.health + '%';
        if (lp.weapon) document.getElementById('weapon-name').innerText = lp.weapon.name;
    }

    draw() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

        if (this.gameState === 'PLAYING') {
            this.drawGrid();

            // Draw Items
            this.items.forEach(item => {
                this.ctx.save();
                this.ctx.translate(item.x, item.y);
                this.ctx.rotate(Date.now() / 500);
                this.ctx.fillStyle = item.color;
                this.ctx.shadowBlur = 10;
                this.ctx.shadowColor = item.color;
                this.ctx.fillRect(-10, -10, 20, 20);
                this.ctx.restore();
            });

            // Draw Projectiles
            this.projectiles.forEach(p => {
                this.ctx.fillStyle = '#fff';
                this.ctx.shadowBlur = 10;
                this.ctx.shadowColor = '#fff';
                this.ctx.beginPath();
                this.ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
                this.ctx.fill();
                this.ctx.shadowBlur = 0;
            });

            Object.values(this.players).forEach(p => {
                if (p.health <= 0) return;
                this.ctx.save();
                this.ctx.translate(p.x, p.y);

                // Draw name tag
                this.ctx.fillStyle = 'white';
                this.ctx.font = '12px Outfit';
                this.ctx.textAlign = 'center';
                this.ctx.fillText(p.name, 0, -35);

                // Draw Health Bar
                this.ctx.fillStyle = 'rgba(255,255,255,0.2)';
                this.ctx.fillRect(-20, -30, 40, 4);
                this.ctx.fillStyle = '#ff3e3e';
                this.ctx.fillRect(-20, -30, 40 * (p.health / 100), 4);

                this.ctx.rotate(p.angle || 0);

                // Draw Player Body
                this.ctx.shadowBlur = 15;
                this.ctx.shadowColor = p.color;
                this.ctx.fillStyle = p.color;
                this.ctx.beginPath();
                this.ctx.arc(0, 0, 20, 0, Math.PI * 2);
                this.ctx.fill();

                // Draw "Gun"
                this.ctx.fillStyle = p.weapon ? p.weapon.color : '#333';
                this.ctx.fillRect(15, -5, 20, 10);

                this.ctx.restore();
            });
        }
    }

    drawGrid() {
        this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
        this.ctx.lineWidth = 1;
        const size = 50;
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

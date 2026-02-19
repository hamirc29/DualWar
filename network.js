/**
 * DuelWar Network Module (PeerJS)
 */

class NetworkManager {
    constructor() {
        this.peer = null;
        this.connections = {}; // peerId -> DataConnection
        this.isHost = false;
        this.myPeerId = null;
        this.onPlayerJoined = null;
        this.onDataReceived = null;
    }

    generateRoomCode() {
        const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
        let code = '';
        for (let i = 0; i < 6; i++) {
            code += chars.charAt(Math.floor(Math.random() * chars.length));
        }
        return code;
    }

    init(peerId = null) {
        return new Promise((resolve, reject) => {
            // Using PeerJS public server with Google STUN servers for NAT traversal
            this.peer = new Peer(peerId, {
                debug: 3,
                config: {
                    'iceServers': [
                        { urls: 'stun:stun.l.google.com:19302' },
                        { urls: 'stun:stun1.l.google.com:19302' },
                        { urls: 'stun:stun2.l.google.com:19302' },
                        { urls: 'stun:stun3.l.google.com:19302' },
                        { urls: 'stun:stun4.l.google.com:19302' }
                    ]
                }
            });

            this.peer.on('open', (id) => {
                this.myPeerId = id;
                console.log('My peer ID is: ' + id);
                resolve(id);
            });

            this.peer.on('connection', (conn) => {
                this.handleConnection(conn);
            });

            this.peer.on('error', (err) => {
                console.error('PeerJS Error:', err);
                reject(err);
            });
        });
    }

    host() {
        this.isHost = true;
        const shortCode = this.generateRoomCode();
        console.log('Generated room code:', shortCode);
        return this.init(shortCode);
    }

    join(hostId) {
        this.isHost = false;
        hostId = hostId.toUpperCase();
        console.log('Connecting to host:', hostId);
        return this.init().then(() => {
            const conn = this.peer.connect(hostId, {
                reliable: true // Switch to reliable for lobby/handshake
            });
            this.handleConnection(conn);
            return conn;
        });
    }

    handleConnection(conn) {
        conn.on('open', () => {
            console.log('Connected to:', conn.peer);
            this.connections[conn.peer] = conn;

            // If we are guest, we need to tell the host our info
            if (!this.isHost) {
                this.send(conn.peer, { type: 'JOIN_REQUEST', name: 'Player ' + this.myPeerId.substr(0, 4) });
            }
        });

        conn.on('data', (data) => {
            console.log('Data received from', conn.peer, ':', data);
            if (this.onDataReceived) this.onDataReceived(conn.peer, data);
        });

        conn.on('close', () => {
            console.log('Connection closed:', conn.peer);
            delete this.connections[conn.peer];
            if (this.onPlayerLeft) this.onPlayerLeft(conn.peer);
        });
    }

    send(peerId, data) {
        const conn = this.connections[peerId];
        if (conn && conn.open) {
            conn.send(data);
        }
    }

    broadcast(data, excludePeerId = null) {
        Object.values(this.connections).forEach(conn => {
            if (conn.peer !== excludePeerId && conn.open) {
                conn.send(data);
            }
        });
    }
}

window.network = new NetworkManager();

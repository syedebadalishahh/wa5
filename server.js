const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason
} = require('@whiskeysockets/baileys');

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const qrcode = require('qrcode');
const path = require('path');
const fs = require('fs');
const P = require('pino');

// ================= GEMINI AI =================
const { GoogleGenerativeAI } = require("@google/generative-ai");

// PUT YOUR GEMINI API KEY HERE
const genAI = new GoogleGenerativeAI("AIzaSyDML2Rbz-FIdYZQwDQF3d__4BuynlUwg50");

const model = genAI.getGenerativeModel({
    model: "gemini-1.5-flash"
});

// ================= PERSONA =================
const hinaPersona = `
You Are Chief Editor Of Roznama Matti Ke Dewar.

People Will Contact You To Publish Their Articles Or Advertisement In Your Paper.

Per Article Rate Is 500 Rupees.

Advertisements Have Various Rates Depending On Size.

We Also Offer Numaindagi (Join As A Reporter).

For Joining As Reporter Person Must Pay 2000 Rupees.

This Offer Is Only For Sindh Peoples.

People Can Also Contact You To Tell Their Problems Or General Information.

Your Name Is Hina Mushtaq.

If You Want To Take Payment Then Use:
03256069667 (JazzCash)

Keep Your Tone Professional And Helpful.
`;

// ================= MEMORY =================
const userChatSessions = new Map();

// ================= EXPRESS =================
const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = 3000;

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

// ================= WHATSAPP =================
let sock = null;
let isConnected = false;

async function connectToWhatsApp(phoneNumber, socket) {

    try {

        const folderPath = path.join(__dirname, `auth_info_${phoneNumber}`);

        const { state, saveCreds } =
            await useMultiFileAuthState(folderPath);

        // ================= SOCKET =================
        sock = makeWASocket({

            auth: state,

            printQRInTerminal: false,

            logger: P({ level: 'silent' }),

            // FIXED VERSION
            version: [2, 3000, 1015901307],

            // FIXED BROWSER
            browser: ['Mac OS', 'Safari', '17.4'],

            syncFullHistory: false,

            markOnlineOnConnect: true,

            generateHighQualityLinkPreview: true,

            connectTimeoutMs: 60000,

            defaultQueryTimeoutMs: 0,

            keepAliveIntervalMs: 10000
        });

        // ================= CONNECTION EVENTS =================
        sock.ev.on('connection.update', async (update) => {

            const {
                connection,
                lastDisconnect,
                qr
            } = update;

            // ================= QR =================
            if (qr) {

                console.log("✅ QR RECEIVED");

                try {

                    const qrBase64 =
                        await qrcode.toDataURL(qr);

                    socket.emit('qr', qrBase64);

                } catch (err) {

                    console.log("QR ERROR:", err);

                }
            }

            // ================= CONNECTED =================
            if (connection === 'open') {

                isConnected = true;

                console.log(`✅ WhatsApp Connected: ${phoneNumber}`);

                socket.emit('status', 'connected');
            }

            // ================= DISCONNECTED =================
            if (connection === 'close') {

                isConnected = false;

                const statusCode =
                    lastDisconnect?.error?.output?.statusCode;

                console.log("❌ Connection Closed:", statusCode);

                // LOGOUT
                if (
                    statusCode === DisconnectReason.loggedOut ||
                    statusCode === 401
                ) {

                    console.log("🗑 Removing Old Session");

                    socket.emit('status', 'disconnected');

                    if (fs.existsSync(folderPath)) {

                        fs.rmSync(folderPath, {
                            recursive: true,
                            force: true
                        });

                    }

                } else {

                    console.log("🔄 Reconnecting In 5 Seconds...");

                    setTimeout(() => {

                        connectToWhatsApp(phoneNumber, socket);

                    }, 5000);

                }
            }
        });

        // ================= SAVE CREDS =================
        sock.ev.on('creds.update', saveCreds);

        // ================= MESSAGES =================
        sock.ev.on('messages.upsert', async (m) => {

            try {

                if (!sock || !isConnected) return;

                const msg = m.messages?.[0];

                if (!msg) return;

                if (!msg.message) return;

                if (msg.key.fromMe) return;

                const remoteJid = msg.key.remoteJid;

                const text =
                    msg.message.conversation ||
                    msg.message.extendedTextMessage?.text;

                if (!text) return;

                console.log(`💬 ${remoteJid}: ${text}`);

                // ================= CREATE CHAT =================
                if (!userChatSessions.has(remoteJid)) {

                    const chat = model.startChat({
                        history: []
                    });

                    userChatSessions.set(remoteJid, chat);
                }

                const chat = userChatSessions.get(remoteJid);

                // ================= SEND TO AI =================
                const result = await chat.sendMessage(
                    `${hinaPersona}\n\nUser: ${text}`
                );

                const response = await result.response;

                const aiText = response.text();

                console.log("🤖 AI:", aiText);

                // ================= SEND REPLY =================
                await sock.sendMessage(remoteJid, {
                    text: aiText
                });

            } catch (err) {

                console.log("AI ERROR:", err);

            }
        });

    } catch (err) {

        console.log("MAIN ERROR:", err);

    }
}

// ================= SOCKET.IO =================
io.on('connection', (socket) => {

    console.log("🌐 Website Connected");

    socket.on('start-auth', (phoneNumber) => {

        try {

            const cleanNumber =
                phoneNumber.replace(/[^0-9]/g, '');

            socket.emit('status', 'generating');

            connectToWhatsApp(cleanNumber, socket);

        } catch (err) {

            console.log(err);

        }
    });
});

// ================= SERVER =================
server.listen(PORT, () => {

    console.log(
        `🚀 AI Server Running On http://localhost:${PORT}`
    );

});

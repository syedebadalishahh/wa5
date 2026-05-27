const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const qrcode = require('qrcode');
const path = require('path');
const fs = require('fs');

// --- NEW GEMINI AI SETUP ---
const { GoogleGenAI } = require('@google/genai');

// Initialize using the new GoogleGenAI class
const ai = new GoogleGenAI({ apiKey: 'AIzaSyDML2Rbz-FIdYZQwDQF3d__4BuynlUwg50' });

const hinaPersona = `You Are Chief Editor Of Roznama Matti Ke Dewar People Will Contact You To Publish Their Articles Or Advertisment In Your Paper. Per Article Rate Is 500 And Advertisement Have Various Rates Depending On Size Of It. And We Also Offer Numaindagi (Join As A Reporter) In which Person have to pay 2000 Rupees only But this offer for join as reporter Is only for Sindh peoples. People can also contact you to tell their problems And general chat or asking information. Your Name Is Hina Mushtaq. If You Want To Take Payment For Anything From Anyone Take It on (03256069667 Jazzcash). This Is All About You. Keep your tone professional, helpful, and answer only what the user asks based on this information.`;

const userChatSessions = new Map();

// --- EXPRESS & SOCKET SETUP ---
const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = 3000;

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

let sock = null;
let isConnected = false; 

async function connectToWhatsApp(phoneNumber, socket) {
    const folderPath = path.join(__dirname, `auth_info_${phoneNumber}`);
    const { state, saveCreds } = await useMultiFileAuthState(folderPath);
    
    sock = makeWASocket({
        auth: state,
        printQRInTerminal: false,
        logger: require('pino')({ level: 'silent' }),
        browser: ['Ubuntu', 'Chrome', '20.0.04'] 
    });

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr && !isConnected) {
            try {
                const qrBase64 = await qrcode.toDataURL(qr);
                socket.emit('qr', qrBase64);
            } catch (err) {
                console.error("Failed to generate QR DataURL", err);
            }
        }

        if (connection === 'open') {
            isConnected = true;
            console.log(`\n✅ WhatsApp Successfully Connected for: ${phoneNumber}\n`);
            socket.emit('status', 'connected');
        }

        if (connection === 'close') {
            isConnected = false;
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            
            if (statusCode === DisconnectReason.loggedOut || statusCode === 401) {
                console.log(`❌ Session invalid (Error ${statusCode}). Auto-deleting folder: auth_info_${phoneNumber}...`);
                socket.emit('status', 'disconnected');
                
                if (fs.existsSync(folderPath)) {
                    fs.rmSync(folderPath, { recursive: true, force: true });
                }
            } else {
                console.log(`⚠️ Temporary disconnect (Code: ${statusCode}). Reconnecting in 3s...`);
                setTimeout(() => connectToWhatsApp(phoneNumber, socket), 3000);
            }
        }
    });

    sock.ev.on('creds.update', async () => {
        await saveCreds();
    });

    // --- AI AUTOMATED REPLY LOGIC ---
    sock.ev.on('messages.upsert', async (m) => {
        if (!sock || !isConnected) return; 

        const msg = m.messages[0];
        if (!msg.message || msg.key.fromMe) return; 

        const remoteJid = msg.key.remoteJid;
        const text = msg.message.conversation || msg.message.extendedTextMessage?.text;

        if (text) {
            console.log(`\n💬 Received message from ${remoteJid}: "${text}"`);
            
            try {
                if (sock.user && sock.user.id) {
                    
                    // 1. Check if user has an active chat history, if not, create one using the new SDK syntax
                    if (!userChatSessions.has(remoteJid)) {
                        console.log(`🆕 Starting new AI chat session for ${remoteJid}`);
                        
                        const chatSession = ai.chats.create({
                            model: "gemini-2.5-flash",
                            config: {
                                systemInstruction: hinaPersona
                            }
                        });
                        
                        userChatSessions.set(remoteJid, chatSession);
                    }

                    const chat = userChatSessions.get(remoteJid);

                    // 2. Send message and get the response text using the updated method
                    console.log(`🧠 Thinking...`);
                    const result = await chat.sendMessage({ message: text });
                    const aiResponse = result.text;

                    // 3. Send Hina's reply to WhatsApp
                    await sock.sendMessage(remoteJid, { text: aiResponse });
                    console.log(`🚀 Sent Hina's reply to ${remoteJid}`);
                    
                } else {
                    console.log("⏳ Session syncing... Message skipped safely.");
                }
            } catch (error) {
                console.error("❌ Failed to process AI response:", error.message);
            }
        }
    });
}

io.on('connection', (socket) => {
    socket.on('start-auth', (phoneNumber) => {
        const cleanNumber = phoneNumber.replace(/[^0-9]/g, '');
        socket.emit('status', 'generating');
        connectToWhatsApp(cleanNumber, socket);
    });
});

server.listen(PORT, () => {
    console.log(`🚀 AI Server running smoothly on http://localhost:${PORT}`);
});

import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import Groq from 'groq-sdk';
import admin from 'firebase-admin';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

// Initialize Firebase Admin
admin.initializeApp({
  credential: admin.credential.cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
  }),
});

const db = admin.firestore();

// Initialize Groq SDK
const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

app.use(cors({ origin: '*' }));
app.use(express.json());

// Health Check
app.get('/health', (req, res) => res.send({ status: 'healthy' }));

// Core Chat Endpoint
app.post('/api/chat', async (req, res) => {
  try {
    const { userId, chatId, message, history } = req.body;

    if (!userId || !message) {
      return res.status(400).json({ error: 'Missing userId or message parameters' });
    }

    let activeChatId = chatId;

    // 1. If no chatId exists, initialize a new Chat Session Thread
    if (!activeChatId) {
      const newChatRef = await db.collection('chats').add({
        userId,
        title: message.length > 28 ? message.substring(0, 28) + '...' : message,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      activeChatId = newChatRef.id;
    }

    // 2. Commit User Message to Firestore
    const messagesCollection = db.collection('chats').doc(activeChatId).collection('messages');
    await messagesCollection.add({
      role: 'user',
      content: message,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    // 3. Format Context History for Groq LLM Execution
    // Include system baseline guidance alongside conversational tracking
    const systemPrompt = { role: 'system', content: 'You are Trailblazer AI, an advanced, elite AI assistant. Provide highly accurate, beautifully structured, and concise answers.' };
    const formattedHistory = history ? history.map(msg => ({ role: msg.role, content: msg.content })) : [];
    const groqMessages = [systemPrompt, ...formattedHistory, { role: 'user', content: message }];

    // 4. Request Generation from Groq API Core Engine
    const completion = await groq.chat.completions.create({
      messages: groqMessages,
      model: 'llama-3.1-70b-versatile',
      temperature: 0.7,
      max_tokens: 2048,
    });

    const aiResponse = completion.choices[0]?.message?.content || "I am unable to generate a response right now.";

    // 5. Commit Generated AI Assistant Response to Firestore
    await messagesCollection.add({
      role: 'assistant',
      content: aiResponse,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    // Update parent document timestamp
    await db.collection('chats').doc(activeChatId).update({
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    // Return completion payload back to the client UI
    return res.status(200).json({
      chatId: activeChatId,
      response: aiResponse,
    });

  } catch (error) {
    console.error('Error handling chat execution:', error);
    return res.status(500).json({ error: 'Internal Server Error processing request' });
  }
});

app.listen(PORT, () => {
  console.log(`🚀 Trailblazer AI Backend running securely on port ${PORT}`);
});
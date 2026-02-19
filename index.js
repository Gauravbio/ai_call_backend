const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");
const { TranscribeTranslatePipeline } = require("./services/transcribeTranslatePipeline");
const { RoomManager } = require("./services/roomManager");
const config = require("./config");

const app = express();
app.use(cors());

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: config.ALLOWED_ORIGINS,
    methods: ["GET", "POST"],
  },
});

const roomManager = new RoomManager();
// Changed: Map of userId -> pipeline (one pipeline per user)
const pipelines = new Map();

// Health check
app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    activePipelines: pipelines.size,
    activeRooms: roomManager.getRoomCount(),
  });
});

io.on("connection", (socket) => {
  console.log(`\n✅ [CONNECTION] User connected: ${socket.id}`);

  socket.on("join-room", async ({roomId}) => {
    try {
      console.log(`\n🔑 [JOIN-ROOM] User ${socket.id} joining room: ${roomId}`);
      
      if (!roomId || typeof roomId !== "string") {
        socket.emit("error", { message: "Invalid room ID" });
        return;
      }

      // Join the socket.io room
      await socket.join(roomId);
      
      // Add user to room manager
      roomManager.addUser(roomId, socket.id);

      // Notify about existing users
      const existingUsers = roomManager.getUsers(roomId).filter((id) => id !== socket.id);
      socket.emit("existing-users", existingUsers);
      socket.to(roomId).emit("user-joined", socket.id);
      
      console.log(`✅ [JOIN-ROOM] User ${socket.id} joined room: ${roomId}`);
      console.log(`   Total users in room: ${roomManager.getUserCount(roomId)}`);

      // Check if user already has a pipeline (shouldn't happen, but safe check)
      if (pipelines.has(socket.id)) {
        console.log(`⚠️  [SETUP] User ${socket.id} already has a pipeline`);
        return;
      }

      // Initialize NEW Pipeline for THIS user
      console.log(`\n🔧 [SETUP] Initializing pipeline for User ${socket.id}...`);
      
      const pipeline = new TranscribeTranslatePipeline(roomId, socket.id);
      
      await pipeline.start(
        (pipelineOutput) => {
          // Emit transcript to everyone in the room
          io.to(roomId).emit("transcript", {
            text: pipelineOutput.transcription.text,
            language: pipelineOutput.transcription.language,
            speaker: socket.id,
            timestamp: pipelineOutput.timestamp,
          });

          // Emit translation to everyone in the room
          io.to(roomId).emit("translation", {
            originalText: pipelineOutput.transcription.text,
            translatedText: pipelineOutput.translation.text,
            sourceLanguage: pipelineOutput.transcription.language,
            targetLanguage: pipelineOutput.translation.language,
            speaker: socket.id,
            timestamp: pipelineOutput.timestamp,
          });

          // EMIT FRAUD SCORE TO EVERYONE IN THE ROOM
          if (pipelineOutput.fraudAnalysis) {
            console.log(`\n📊 [FRAUD SCORE] Broadcasting to room ${roomId}`);
            console.log(`   Speaker: ${socket.id}`);
            console.log(`   Fraud Score: ${pipelineOutput.fraudAnalysis.fraudScore}%`);
            console.log(`   Risk Level: ${pipelineOutput.fraudAnalysis.riskLevel}`);

            // Emit to ENTIRE ROOM - everyone sees the fraud score
            io.to(roomId).emit("fraud-score", {
              speaker: socket.id,
              message: pipelineOutput.translation.text,
              summary: pipelineOutput.fraudAnalysis.summary,
              fraudScore: pipelineOutput.fraudAnalysis.fraudScore,
              riskLevel: pipelineOutput.fraudAnalysis.riskLevel,
              redFlags: pipelineOutput.fraudAnalysis.redFlags,
              reasoning: pipelineOutput.fraudAnalysis.reasoning,
              matchedPatterns: pipelineOutput.fraudAnalysis.matchedPatterns,
              kbEnhanced: pipelineOutput.fraudAnalysis.kbEnhanced,
              kbMatches: pipelineOutput.fraudAnalysis.kbMatches,
              confidence: pipelineOutput.fraudAnalysis.confidence,
              timestamp: pipelineOutput.timestamp,
            });

            // Log for monitoring
            logFraudDetection(roomId, socket.id, pipelineOutput);
          }

          // Complete pipeline output
          io.to(roomId).emit("pipeline-output", {
            ...pipelineOutput,
            speaker: socket.id,
          });
        },
        {
          sourceLanguage: "hi",
          targetLanguage: "en",
          autoDetectLanguage: true,
        }
      );

      // Store pipeline with userId as key
      pipelines.set(socket.id, pipeline);
      console.log(`✅ [SETUP] Pipeline initialized for User ${socket.id}`);
      console.log(`   Total active pipelines: ${pipelines.size}\n`);

    } catch (error) {
      console.error(`\n❌ [JOIN-ROOM] Error:`, error.message);
      socket.emit("error", { message: "Failed to join room" });
    }
  });

  // Handle audio stream - CRITICAL: Each user's audio goes to THEIR pipeline only
  socket.on("audio-stream", async ({ audio, roomId }) => {
    try {
      if (!audio || !roomId) {
        return;
      }

      // Get THIS user's pipeline
      const pipeline = pipelines.get(socket.id);
      if (!pipeline) {
        console.error(`❌ [AUDIO] No pipeline found for user ${socket.id}`);
        return;
      }

      // Send audio to THIS user's pipeline only
      const audioBuffer = Buffer.from(audio);
      await pipeline.sendAudio(audioBuffer);

    } catch (error) {
      console.error(`\n❌ [AUDIO-STREAM] Error for user ${socket.id}:`, error.message);
    }
  });

  // NEW: Reset conversation for a specific user when they dismiss alarm
  socket.on("reset-conversation", async ({ roomId, targetUserId }) => {
    try {
      console.log(`\n🔄 [RESET-CONVERSATION] Request from ${socket.id} in room ${roomId}`);
      
      // Validate that the requester is in the room
      if (!roomManager.isUserInRoom(roomId, socket.id)) {
        console.error(`❌ [RESET] User ${socket.id} not in room ${roomId}`);
        socket.emit("reset-conversation-error", { 
          message: "You are not in this room" 
        });
        return;
      }

      // Determine which user to reset
      const userToReset = targetUserId || socket.id;
      
      // Validate target user is in the room
      if (!roomManager.isUserInRoom(roomId, userToReset)) {
        console.error(`❌ [RESET] Target user ${userToReset} not in room ${roomId}`);
        socket.emit("reset-conversation-error", { 
          message: "Target user not in room" 
        });
        return;
      }

      // Get the target user's pipeline
      const pipeline = pipelines.get(userToReset);
      if (!pipeline) {
        console.error(`❌ [RESET] No pipeline found for user ${userToReset}`);
        socket.emit("reset-conversation-error", { 
          message: "No active pipeline for target user" 
        });
        return;
      }

      // Reset the conversation in Bedrock service
      if (pipeline.bedrockService && pipeline.bedrockService.isActive) {
        const resetResult = pipeline.bedrockService.resetConversation();
        
        console.log(`✅ [RESET] Conversation reset for user ${userToReset}`);
        console.log(`   Requested by: ${socket.id}`);
        console.log(`   Previous analyses: ${resetResult.previousStats.totalAnalyses}`);
        console.log(`   Previous high risk detections: ${resetResult.previousStats.highRiskDetections}`);
        
        // Notify the user who initiated the reset
        socket.emit("reset-conversation-success", {
          userId: userToReset,
          message: "Conversation history reset successfully",
          resetResult: resetResult,
        });

        // Notify the room about the reset (optional, can be removed if you want it silent)
        io.to(roomId).emit("conversation-reset-notification", {
          userId: userToReset,
          resetBy: socket.id,
          timestamp: new Date().toISOString(),
        });

      } else {
        console.error(`❌ [RESET] Bedrock service not active for user ${userToReset}`);
        socket.emit("reset-conversation-error", { 
          message: "Analysis service not active" 
        });
      }

    } catch (error) {
      console.error(`\n❌ [RESET-CONVERSATION] Error:`, error.message);
      socket.emit("reset-conversation-error", { 
        message: `Failed to reset conversation: ${error.message}` 
      });
    }
  });

  // Get stats for this user's pipeline
  socket.on("get-stats", () => {
    try {
      const pipeline = pipelines.get(socket.id);
      if (pipeline) {
        const stats = pipeline.getStats();
        socket.emit("stats", stats);
      } else {
        socket.emit("stats", { error: "No active pipeline" });
      }
    } catch (error) {
      console.error(`\n❌ [GET-STATS] Error:`, error.message);
    }
  });

  // Get room stats (all users)
  socket.on("get-room-stats", ({ roomId }) => {
    try {
      const users = roomManager.getUsers(roomId);
      const roomStats = {
        roomId: roomId,
        userCount: users.length,
        users: users.map(userId => {
          const pipeline = pipelines.get(userId);
          return {
            userId: userId,
            hasActivePipeline: !!pipeline,
            stats: pipeline ? pipeline.getStats() : null,
          };
        }),
      };
      socket.emit("room-stats", roomStats);
    } catch (error) {
      console.error(`\n❌ [GET-ROOM-STATS] Error:`, error.message);
    }
  });

  // WebRTC signaling
  socket.on("offer", ({ offer, to }) => {
    io.to(to).emit("offer", { offer, from: socket.id });
  });

  socket.on("answer", ({ answer, to }) => {
    io.to(to).emit("answer", { answer, from: socket.id });
  });

  socket.on("ice-candidate", ({ candidate, to }) => {
    io.to(to).emit("ice-candidate", { candidate, from: socket.id });
  });

  // Handle disconnect
  socket.on("disconnect", async () => {
    console.log(`\n❌ [DISCONNECT] User disconnected: ${socket.id}`);

    // Stop and remove THIS user's pipeline
    const pipeline = pipelines.get(socket.id);
    if (pipeline) {
      await pipeline.stop();
      pipelines.delete(socket.id);
      console.log(`   Stopped pipeline for user ${socket.id}`);
    }

    // Remove user from all rooms
    const rooms = roomManager.getUserRooms(socket.id);
    rooms.forEach((roomId) => {
      roomManager.removeUser(roomId, socket.id);
      socket.to(roomId).emit("user-left", socket.id);
      console.log(`   Removed user ${socket.id} from room ${roomId}`);
    });

    console.log(`   Remaining active pipelines: ${pipelines.size}\n`);
  });
});

/**
 * Log fraud detection for monitoring
 */
function logFraudDetection(roomId, speakerId, pipelineOutput) {
  const { fraudAnalysis, translation } = pipelineOutput;
  
  if (fraudAnalysis.riskLevel === "HIGH") {
    console.log(`\n${'🚨'.repeat(40)}`);
    console.log(`🚨 [HIGH FRAUD RISK DETECTED] 🚨`);
    console.log(`${'🚨'.repeat(40)}`);
    console.log(`   Room: ${roomId}`);
    console.log(`   Speaker: ${speakerId}`);
    console.log(`   Fraud Score: ${fraudAnalysis.fraudScore}%`);
    console.log(`   Confidence: ${(fraudAnalysis.confidence.final * 100).toFixed(1)}%`);
    console.log(`   KB Enhanced: ${fraudAnalysis.kbEnhanced ? 'YES' : 'NO'}`);
    if (fraudAnalysis.kbEnhanced) {
      console.log(`   KB Matches: ${fraudAnalysis.kbMatches}`);
    }
    console.log(`   Message: "${translation.text}"`);
    console.log(`   Summary: ${fraudAnalysis.summary}`);
    console.log(`   Red Flags: ${fraudAnalysis.redFlags.join(', ')}`);
    console.log(`   Matched Patterns: ${fraudAnalysis.matchedPatterns.join(', ')}`);
    console.log(`${'🚨'.repeat(40)}\n`);
    
    // In production: Send alerts, store in database, trigger monitoring
    // await db.fraudDetections.insert({ roomId, speakerId, fraudAnalysis });
    // await sendAlert({ roomId, speakerId, fraudAnalysis });
  } else if (fraudAnalysis.riskLevel === "MEDIUM") {
    console.log(`\n⚠️  [MEDIUM FRAUD RISK] Room: ${roomId}, Speaker: ${speakerId}`);
    console.log(`   Score: ${fraudAnalysis.fraudScore}%`);
    console.log(`   Confidence: ${(fraudAnalysis.confidence.final * 100).toFixed(1)}%`);
    console.log(`   Red Flags: ${fraudAnalysis.redFlags.join(', ')}\n`);
  }
}

const PORT = config.PORT || 3001;
server.listen(PORT, () => {
  console.log(`\n${'='.repeat(80)}`);
  console.log(`🚀 Server Started - Fraud Detection System`);
  console.log(`${'='.repeat(80)}`);
  console.log(`   Port: ${PORT}`);
  console.log(`   Architecture: One pipeline per user (proper separation)`);
  console.log(`   Mode: Bidirectional (analyzes all participants independently)`);
  console.log(`   Fraud scores: Broadcast to entire room`);
  console.log(`   KB Enhancement: Enabled`);
  console.log(`   Conversation Reset: Enabled`);
  console.log(`${'='.repeat(80)}\n`);
});

// Graceful shutdown
const shutdown = async () => {
  console.log(`\n🛑 Shutting down...`);
  
  // Stop all pipelines
  for (const [socketId, pipeline] of pipelines.entries()) {
    console.log(`   Stopping pipeline for user ${socketId}...`);
    await pipeline.stop();
  }
  pipelines.clear();

  server.close(() => {
    console.log(`✅ Server closed\n`);
    process.exit(0);
  });

  // Force exit after 10 seconds
  setTimeout(() => {
    console.error(`❌ Forced shutdown after timeout`);
    process.exit(1);
  }, 10000);
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

module.exports = { app, server, io };
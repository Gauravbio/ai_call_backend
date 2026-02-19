const { TranscriptionService } = require("./transcriptionService");
const { TranslationService } = require("./translationService");
const {
  BedrockScamDetectionService,
} = require("./bedrockscamdetectionservice");
const {
  BedrockRuntimeClient,
  InvokeModelCommand,
} = require("@aws-sdk/client-bedrock-runtime");
const {
  BedrockAgentRuntimeClient,
  RetrieveCommand,
} = require("@aws-sdk/client-bedrock-agent-runtime");
const config = require("../config");

/**
 * Optimized Pipeline: Transcription → Translation → Embeddings → KB Retrieval (ONCE) → Fraud Analysis
 * KB retrieval happens ONCE in pipeline, results passed to BedrockService
 * 
 * IMPORTANT: Create ONE pipeline instance PER USER, not per room
 * Each user's audio should go to their own pipeline instance
 */
class TranscribeTranslatePipeline {
  constructor(roomId, userId, pipelineConfig = {}) {
    this.roomId = roomId;
    this.userId = userId; // THIS user's ID - only processes THIS user's audio
    this.transcriptionService = null;
    this.translationService = null;
    this.bedrockService = null;
    this.isActive = false;
    this.pipelineCallback = null;
    this.detectedLanguage = null;

    // AWS Clients for embeddings and KB
    const awsRegion = pipelineConfig.awsRegion || config.AWS_REGION;
    const credentials = {
      accessKeyId: config.AWS_ACCESS_KEY_ID,
      secretAccessKey: config.AWS_SECRET_ACCESS_KEY,
    };

    this.bedrockRuntimeClient = new BedrockRuntimeClient({
      region: awsRegion,
      credentials,
    });
    
    this.bedrockAgentClient = new BedrockAgentRuntimeClient({
      region: awsRegion,
      credentials,
    });

    // Configuration
    this.config = {
      knowledgeBaseId: pipelineConfig.knowledgeBaseId || config.FRAUD_KB_ID,
      embeddingModel: pipelineConfig.embeddingModel || config.EMBEDDING_MODEL,
      retrievalTopK: pipelineConfig.retrievalTopK || config.KB_RETRIEVAL_TOP_K,
      relevanceThreshold: pipelineConfig.relevanceThreshold || config.KB_RELEVANCE_THRESHOLD,
      enableSemanticCaching: pipelineConfig.enableSemanticCaching !== false && config.ENABLE_SEMANTIC_CACHING,
      useHybridSearch: pipelineConfig.useHybridSearch !== false && config.KB_USE_HYBRID_SEARCH,
      kbEnabled: pipelineConfig.kbEnabled !== false && config.KB_ENABLED,
    };

    // Semantic cache for embeddings (reduces API calls)
    this.embeddingCache = new Map();
    this.maxCacheSize = config.MAX_CACHE_SIZE || 100;

    // Pipeline statistics
    this.stats = {
      transcriptionsReceived: 0,
      translationsCompleted: 0,
      embeddingsGenerated: 0,
      kbRetrievalsCompleted: 0,
      analysesCompleted: 0,
      cacheHits: 0,
      errors: 0,
      startTime: null,
      lastActivityTime: null,
    };
  }

  /**
   * Start the pipeline with all services
   */
  async start(onPipelineOutput, options = {}) {
    try {
      this.pipelineCallback = onPipelineOutput;
      this.stats.startTime = new Date().toISOString();

      console.log(`🚀 [PIPELINE] Starting - Room: ${this.roomId}, User: ${this.userId}`);

      // Verify KB connectivity if enabled
      if (this.config.kbEnabled) {
        await this.verifyKnowledgeBaseAccess();
      }

      // Initialize Bedrock Service (WITHOUT KB config - we handle KB in pipeline)
      this.bedrockService = new BedrockScamDetectionService(
        this.roomId,
        this.userId,
        { enabled: false }
      );
      const bedrockStarted = await this.bedrockService.start();

      if (!bedrockStarted) {
        throw new Error("Failed to start Bedrock Service");
      }

      // Initialize Translation Service
      this.translationService = new TranslationService(
        this.roomId,
        this.userId
      );
      const translationStarted = await this.translationService.start(
        this.handleTranslationOutput.bind(this),
        {
          sourceLanguage: options.sourceLanguage || config.DEFAULT_SOURCE_LANGUAGE,
          targetLanguage: options.targetLanguage || config.DEFAULT_TARGET_LANGUAGE,
        }
      );

      if (!translationStarted) {
        throw new Error("Failed to start Translation Service");
      }

      // Initialize Transcription Service
      this.transcriptionService = new TranscriptionService(
        this.roomId,
        this.userId
      );
      await this.transcriptionService.start(
        this.handleTranscriptionOutput.bind(this)
      );

      this.isActive = true;

      console.log(`✅ [PIPELINE] Successfully Started - User ${this.userId}\n`);

      return true;
    } catch (error) {
      console.error(`❌ [PIPELINE] Failed to start:`, error.message);
      await this.stop();
      return false;
    }
  }

  /**
   * Verify Knowledge Base access
   */
  async verifyKnowledgeBaseAccess() {
    try {
      const testQuery = "fraud scam payment urgency";
      const command = new RetrieveCommand({
        knowledgeBaseId: this.config.knowledgeBaseId,
        retrievalQuery: {
          text: testQuery,
        },
        retrievalConfiguration: {
          vectorSearchConfiguration: {
            numberOfResults: 1,
          },
        },
      });

      await this.bedrockAgentClient.send(command);
      console.log(`✅ [PIPELINE] Knowledge Base connected`);
    } catch (error) {
      console.warn(`⚠️  [PIPELINE] KB verification failed - continuing without KB`);
      this.config.kbEnabled = false;
    }
  }

  /**
   * Generate Titan embeddings for text
   */
  async generateEmbedding(text) {
    try {
      // Check cache first
      if (this.config.enableSemanticCaching) {
        const cacheKey = this.getCacheKey(text);
        if (this.embeddingCache.has(cacheKey)) {
          this.stats.cacheHits++;
          return this.embeddingCache.get(cacheKey);
        }
      }

      const command = new InvokeModelCommand({
        modelId: this.config.embeddingModel,
        contentType: "application/json",
        accept: "application/json",
        body: JSON.stringify({
          inputText: text,
          dimensions: config.EMBEDDING_DIMENSIONS || 1024,
          normalize: config.EMBEDDING_NORMALIZE !== false,
        }),
      });

      const response = await this.bedrockRuntimeClient.send(command);
      const responseBody = JSON.parse(new TextDecoder().decode(response.body));
      
      const embedding = responseBody.embedding;
      this.stats.embeddingsGenerated++;

      // Cache the embedding
      if (this.config.enableSemanticCaching) {
        const cacheKey = this.getCacheKey(text);
        this.embeddingCache.set(cacheKey, embedding);
        
        // Maintain cache size
        if (this.embeddingCache.size > this.maxCacheSize) {
          const firstKey = this.embeddingCache.keys().next().value;
          this.embeddingCache.delete(firstKey);
        }
      }

      return embedding;
    } catch (error) {
      console.error(`❌ [EMBEDDING] Error:`, error.message);
      this.stats.errors++;
      return null;
    }
  }

  /**
   * Retrieve relevant fraud patterns from Knowledge Base - HAPPENS ONCE
   */
  async retrieveFromKnowledgeBase(text, conversationContext = "") {
    if (!this.config.kbEnabled) {
      return {
        results: [],
        totalRetrieved: 0,
        highConfidenceMatches: 0,
        patterns: [],
        kbContext: "",
      };
    }

    try {
      // Enhance query with context for better retrieval
      const enhancedQuery = conversationContext 
        ? `${text}. Previous context: ${conversationContext.substring(0, 200)}`
        : text;

      const command = new RetrieveCommand({
        knowledgeBaseId: this.config.knowledgeBaseId,
        retrievalQuery: {
          text: enhancedQuery,
        },
        retrievalConfiguration: {
          vectorSearchConfiguration: {
            numberOfResults: this.config.retrievalTopK,
            overrideSearchType: this.config.useHybridSearch ? "HYBRID" : "SEMANTIC",
          },
        },
      });

      const response = await this.bedrockAgentClient.send(command);
      this.stats.kbRetrievalsCompleted++;

      const results = response.retrievalResults || [];
      
      const relevantResults = results.filter(
        (result) => result.score >= this.config.relevanceThreshold
      );

      // Only log if high relevance matches found
      if (relevantResults.length > 0) {
        const maxScore = Math.max(...relevantResults.map(r => r.score));
        console.log(`📚 [KB] User ${this.userId}: ${relevantResults.length} relevant matches (Max: ${(maxScore * 100).toFixed(1)}%)`);
      }

      // Extract patterns using improved logic
      const patterns = this.extractFraudPatterns(relevantResults);
      const kbContext = this.buildKBContextString(relevantResults);

      return {
        results: relevantResults,
        totalRetrieved: results.length,
        highConfidenceMatches: relevantResults.length,
        patterns: patterns,
        kbContext: kbContext,
      };
    } catch (error) {
      console.error(`❌ [KB RETRIEVAL] Error:`, error.message);
      this.stats.errors++;
      return {
        results: [],
        totalRetrieved: 0,
        highConfidenceMatches: 0,
        patterns: [],
        kbContext: "",
      };
    }
  }

  /**
   * IMPROVED: Extract fraud patterns with better keyword detection
   */
  extractFraudPatterns(results) {
    const patterns = [];
    const seenPatterns = new Set();
    
    results.forEach((result) => {
      const text = result.content.text.toLowerCase();
      const score = result.score;
      
      // Comprehensive pattern detection
      const detectedPatterns = [];
      
      // Urgency Tactics
      if (text.match(/\b(urgent|immediately|now|today|limited time|act fast|hurry|expires|deadline|last chance)\b/)) {
        detectedPatterns.push("URGENCY_TACTICS");
      }
      
      // Authority Impersonation
      if (text.match(/\b(irs|government|police|fbi|officer|agent|bank|microsoft|apple|amazon|social security|medicare)\b/)) {
        detectedPatterns.push("AUTHORITY_IMPERSONATION");
      }
      
      // Payment Requests
      if (text.match(/\b(gift card|wire transfer|bitcoin|cryptocurrency|western union|moneygram|cash|prepaid|payment|pay now|send money)\b/)) {
        detectedPatterns.push("PAYMENT_REQUEST");
      }
      
      // Info Gathering
      if (text.match(/\b(ssn|social security number|password|pin|account number|routing number|credit card|cvv|verify|confirm|provide)\b/)) {
        detectedPatterns.push("INFO_GATHERING");
      }
      
      // Threats
      if (text.match(/\b(arrest|jail|lawsuit|legal action|suspended|frozen|closed|seized|warrant|court|fine)\b/)) {
        detectedPatterns.push("THREAT");
      }
      
      // Prize/Lottery Scams
      if (text.match(/\b(won|winner|prize|lottery|sweepstakes|congratulations|selected|claim|free|gift)\b/)) {
        detectedPatterns.push("PRIZE_SCAM");
      }
      
      // Investment Fraud
      if (text.match(/\b(invest|investment|guaranteed|return|profit|earn money|no risk|opportunity|scheme)\b/)) {
        detectedPatterns.push("INVESTMENT_FRAUD");
      }
      
      // Tech Support Scams
      if (text.match(/\b(virus|malware|infected|hacked|security alert|tech support|remote access|teamviewer|anydesk|computer problem)\b/)) {
        detectedPatterns.push("TECH_SUPPORT_SCAM");
      }
      
      // Romance Scams
      if (text.match(/\b(love|relationship|meet|dating|lonely|stranded|emergency|help me|need money)\b/)) {
        detectedPatterns.push("ROMANCE_SCAM");
      }
      
      // Emergency/Grandparent Scams
      if (text.match(/\b(emergency|accident|hospital|bail|trouble|help|grandson|granddaughter|family member)\b/)) {
        detectedPatterns.push("EMERGENCY_SCAM");
      }

      // Add detected patterns
      if (detectedPatterns.length === 0) {
        detectedPatterns.push("FRAUD_INDICATOR");
      }

      detectedPatterns.forEach((patternType) => {
        const patternKey = `${patternType}-${score}`;
        if (!seenPatterns.has(patternKey)) {
          seenPatterns.add(patternKey);
          patterns.push({
            type: patternType,
            confidence: score,
            description: result.content.text.substring(0, 200),
            source: result.location?.s3Location?.uri || result.location?.webLocation?.url || "knowledge-base",
            relevanceScore: score,
            metadata: result.metadata || {},
          });
        }
      });
    });

    return patterns;
  }

  /**
   * Build KB context string for Claude analysis
   */
  buildKBContextString(results) {
    if (results.length === 0) {
      return "";
    }

    const contextParts = results.map((result, idx) => {
      return `[KB Pattern ${idx + 1}] (Relevance: ${(result.score * 100).toFixed(1)}%)\n${result.content.text}`;
    });

    return `\n\nRELEVANT FRAUD PATTERNS FROM KNOWLEDGE BASE:\n${contextParts.join('\n\n')}`;
  }

  /**
   * Handle transcription output
   * IMPORTANT: This should ONLY receive audio from THIS user (this.userId)
   */
  async handleTranscriptionOutput(transcript) {
    try {
      this.stats.transcriptionsReceived++;
      this.stats.lastActivityTime = new Date().toISOString();

      console.log(`🎤 [User ${this.userId}] "${transcript}"`);

      if (this.translationService && this.translationService.isActive) {
        await this.translationService.translateText(
          transcript,
          this.detectedLanguage
        );
      } else {
        console.error(`❌ Translation service not active`);
        this.stats.errors++;
      }
    } catch (error) {
      console.error(`❌ [TRANSCRIPT] Error:`, error.message);
      this.stats.errors++;
    }
  }

  /**
   * Handle translation output - KB RETRIEVAL HAPPENS HERE (ONCE)
   */
  async handleTranslationOutput(translationResult) {
    try {
      this.stats.translationsCompleted++;
      this.stats.lastActivityTime = new Date().toISOString();

      const translatedText = translationResult.translatedText;
      console.log(`🌐 [User ${this.userId}] "${translatedText}"`);

      // Generate embedding for translated text (if KB enabled)
      let embedding = null;
      if (this.config.kbEnabled) {
        // embedding = await this.generateEmbedding(translatedText);
      }

      // Get conversation context for better KB retrieval
      const conversationContext = this.bedrockService?.conversationHistory
        .slice(-3)
        .map(msg => msg.text)
        .join(' ') || '';

      // KB RETRIEVAL HAPPENS ONCE HERE - results passed to BedrockService
      const kbResults = await this.retrieveFromKnowledgeBase(
        translatedText,
        conversationContext
      );

      // Add to conversation history with THIS user's ID
      if (this.bedrockService && this.bedrockService.isActive) {
        this.bedrockService.addToConversation(translatedText, this.userId);

        // Analyze for fraud with KB context (NO KB CALL IN BEDROCK SERVICE)
        const analysisResult = await this.bedrockService.analyzeConversation(
          translatedText,
          this.userId, // Always THIS user's ID
          {
            kbContext: kbResults,
          }
        );

        if (analysisResult) {
          this.handleBedrockAnalysisOutput(
            translationResult,
            analysisResult,
            kbResults,
          );
        } else {
          this.emitPipelineOutput(translationResult, null, kbResults);
        }
      } else {
        console.error(`❌ Bedrock service not active`);
        this.emitPipelineOutput(translationResult, null, kbResults);
      }
    } catch (error) {
      console.error(`❌ [TRANSLATION] Error:`, error.message);
      this.stats.errors++;
    }
  }

  /**
   * Handle Bedrock analysis output with KB enrichment
   */
  handleBedrockAnalysisOutput(translationResult, analysisResult, kbResults) {
    try {
      this.stats.analysesCompleted++;
      this.stats.lastActivityTime = new Date().toISOString();

      this.emitPipelineOutput(translationResult, analysisResult, kbResults);
    } catch (error) {
      console.error(`❌ [ANALYSIS] Error:`, error.message);
      this.stats.errors++;
    }
  }

  /**
   * Emit complete pipeline output with KB enrichment
   */
  emitPipelineOutput(translationResult, analysisResult, kbResults ) {
    if (this.pipelineCallback) {
      const pipelineOutput = {
        userId: this.userId, // Always THIS user's ID
        roomId: this.roomId,
        transcription: {
          text: translationResult.originalText,
          language: translationResult.sourceLanguage,
        },
        translation: {
          text: translationResult.translatedText,
          language: translationResult.targetLanguage,
        },
        knowledgeBase: {
          enabled: this.config.kbEnabled,
          totalMatches: kbResults.totalRetrieved,
          relevantMatches: kbResults.highConfidenceMatches,
          patterns: kbResults.patterns,
          threshold: this.config.relevanceThreshold,
        },
        fraudAnalysis: analysisResult
          ? {
              summary: analysisResult.summary,
              fraudScore: analysisResult.fraudScore,
              riskLevel: analysisResult.riskLevel,
              redFlags: analysisResult.redFlags,
              reasoning: analysisResult.reasoning,
              matchedPatterns: analysisResult.matchedPatterns || [],
              kbPatterns: kbResults.patterns.map((p) => p.type),
              kbEnhanced: analysisResult.kbEnhanced,
              kbMatches: analysisResult.kbMatches,
              confidence: analysisResult.confidence,
            }
          : null,
        timestamp: translationResult.timestamp,
      };

      this.pipelineCallback(pipelineOutput);
    }
  }

  /**
   * Generate cache key for embeddings
   */
  getCacheKey(text) {
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
      const char = text.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash = hash & hash;
    }
    return hash.toString();
  }

  /**
   * Send audio data to the pipeline
   * CRITICAL: This should ONLY receive audio from THIS user (this.userId)
   * The caller MUST ensure they're sending the correct user's audio to the correct pipeline
   */
  async sendAudio(audioBuffer) {
    if (!this.isActive || !this.transcriptionService) {
      return;
    }

    try {
      await this.transcriptionService.sendAudio(audioBuffer);
    } catch (error) {
      console.error(`❌ [PIPELINE] Error sending audio:`, error.message);
      this.stats.errors++;
    }
  }

  /**
   * Get comprehensive pipeline statistics
   */
  getStats() {
    const uptime = this.stats.startTime
      ? Date.now() - new Date(this.stats.startTime).getTime()
      : 0;

    return {
      userId: this.userId,
      roomId: this.roomId,
      isActive: this.isActive,
      stats: {
        ...this.stats,
        uptime: uptime,
        cacheHitRate:
          this.stats.embeddingsGenerated > 0
            ? ((this.stats.cacheHits / this.stats.embeddingsGenerated) * 100).toFixed(2)
            : 0,
      },
      services: {
        transcription: this.transcriptionService?.getStatus() || null,
        translation: this.translationService?.getStatus() || null,
        bedrock: this.bedrockService?.getStats() || null,
      },
      config: {
        kbEnabled: this.config.kbEnabled,
        embeddingModel: this.config.embeddingModel,
        knowledgeBaseId: this.config.knowledgeBaseId,
        retrievalTopK: this.config.retrievalTopK,
        relevanceThreshold: this.config.relevanceThreshold,
        useHybridSearch: this.config.useHybridSearch,
        semanticCaching: this.config.enableSemanticCaching,
      },
    };
  }

  /**
   * Clear embedding cache
   */
  clearCache() {
    this.embeddingCache.clear();
  }

  /**
   * Stop the pipeline
   */
  async stop() {
    try {
      this.isActive = false;

      if (this.transcriptionService) {
        await this.transcriptionService.stop();
        this.transcriptionService = null;
      }

      if (this.translationService) {
        await this.translationService.stop();
        this.translationService = null;
      }

      if (this.bedrockService) {
        await this.bedrockService.stop();
        this.bedrockService = null;
      }

      this.clearCache();
      this.pipelineCallback = null;

      console.log(`✅ [PIPELINE] Stopped - User ${this.userId}\n`);
    } catch (error) {
      console.error(`❌ [PIPELINE] Error stopping:`, error.message);
    }
  }
}

module.exports = { TranscribeTranslatePipeline };
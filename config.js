require("dotenv").config();

module.exports = {
  // Server Configuration
  PORT: process.env.PORT || 3001,
  NODE_ENV: process.env.NODE_ENV || "development",
  ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(",")
    : ["http://localhost:3000"],

  // AWS Configuration
  AWS_REGION: process.env.AWS_REGION || "us-east-1",
  AWS_ACCESS_KEY_ID: process.env.AWS_ACCESS_KEY_ID,
  AWS_SECRET_ACCESS_KEY: process.env.AWS_SECRET_ACCESS_KEY,

  // AWS Transcribe Configuration
  TRANSCRIBE_LANGUAGE_CODE: process.env.TRANSCRIBE_LANGUAGE_CODE || "hi-IN", // Hindi (India)
  SAMPLE_RATE: parseInt(process.env.SAMPLE_RATE || "16000", 10),
  ENABLE_LANGUAGE_IDENTIFICATION: process.env.ENABLE_LANGUAGE_IDENTIFICATION === "true",

  // AWS Bedrock Configuration
  BEDROCK_MODEL_ID: process.env.BEDROCK_MODEL_ID || "anthropic.claude-3-5-sonnet-20241022-v2:0",
  BEDROCK_MAX_TOKENS: parseInt(process.env.BEDROCK_MAX_TOKENS || "1500", 10),
  BEDROCK_TEMPERATURE: parseFloat(process.env.BEDROCK_TEMPERATURE || "0.2"),
  
  // Scam Detection Configuration
  SCAM_DETECTION_ENABLED: process.env.SCAM_DETECTION_ENABLED !== "false", // Enabled by default
  HIGH_RISK_THRESHOLD: parseInt(process.env.HIGH_RISK_THRESHOLD || "81", 10),
  MEDIUM_RISK_THRESHOLD: parseInt(process.env.MEDIUM_RISK_THRESHOLD || "31", 10),
  CONVERSATION_HISTORY_LENGTH: parseInt(process.env.CONVERSATION_HISTORY_LENGTH || "20", 10),

  // ============================================================================
  // KNOWLEDGE BASE CONFIGURATION (NEW - For High Accuracy)
  // ============================================================================
  
  // Knowledge Base Settings
  FRAUD_KB_ID: process.env.FRAUD_KB_ID || "",
  KB_ENABLED: process.env.KB_ENABLED !== "false", // Enabled by default for maximum accuracy
  KB_RETRIEVAL_TOP_K: parseInt(process.env.KB_RETRIEVAL_TOP_K || "5", 10),
  KB_RELEVANCE_THRESHOLD: parseFloat(process.env.KB_RELEVANCE_THRESHOLD || "0.6"),
  KB_USE_HYBRID_SEARCH: process.env.KB_USE_HYBRID_SEARCH !== "false", // Hybrid search (semantic + keyword)

  // ============================================================================
  // EMBEDDING CONFIGURATION (NEW - For Semantic Search)
  // ============================================================================
  
  // Titan Embedding Model Settings
  EMBEDDING_MODEL: process.env.EMBEDDING_MODEL || "amazon.titan-embed-text-v2:0",
  EMBEDDING_DIMENSIONS: parseInt(process.env.EMBEDDING_DIMENSIONS || "1024", 10),
  EMBEDDING_NORMALIZE: process.env.EMBEDDING_NORMALIZE !== "false", // Normalize vectors
  
  // Embedding Cache Settings (Performance Optimization)
  ENABLE_SEMANTIC_CACHING: process.env.ENABLE_SEMANTIC_CACHING !== "false",
  MAX_CACHE_SIZE: parseInt(process.env.MAX_CACHE_SIZE || "100", 10),

  // ============================================================================
  // CONFIDENCE BOOSTING CONFIGURATION (NEW - For KB-Enhanced Accuracy)
  // ============================================================================
  
  // KB Confidence Boost Settings
  KB_MATCH_BOOST: parseFloat(process.env.KB_MATCH_BOOST || "0.08"), // Boost per KB match
  KB_MAX_BOOST: parseFloat(process.env.KB_MAX_BOOST || "0.25"), // Maximum boost from match count
  HIGH_CONFIDENCE_PATTERN_BOOST: parseFloat(process.env.HIGH_CONFIDENCE_PATTERN_BOOST || "0.05"),
  HIGH_CONFIDENCE_MAX_BOOST: parseFloat(process.env.HIGH_CONFIDENCE_MAX_BOOST || "0.15"),
  HIGH_CONFIDENCE_THRESHOLD: parseFloat(process.env.HIGH_CONFIDENCE_THRESHOLD || "0.80"),

  // ============================================================================
  // TRANSLATION CONFIGURATION
  // ============================================================================
  
  // Translation Settings
  DEFAULT_SOURCE_LANGUAGE: process.env.DEFAULT_SOURCE_LANGUAGE || "hi",
  DEFAULT_TARGET_LANGUAGE: process.env.DEFAULT_TARGET_LANGUAGE || "en",

  // ============================================================================
  // PERFORMANCE CONFIGURATION
  // ============================================================================
  
  // Batch Processing
  ENABLE_BATCH_PROCESSING: process.env.ENABLE_BATCH_PROCESSING !== "false",
  BATCH_SIZE: parseInt(process.env.BATCH_SIZE || "5", 10),
  MAX_CONCURRENT_ANALYSES: parseInt(process.env.MAX_CONCURRENT_ANALYSES || "3", 10),

  // Rate Limiting
  MAX_REQUESTS_PER_MINUTE: parseInt(process.env.MAX_REQUESTS_PER_MINUTE || "60", 10),
  ENABLE_RATE_LIMITING: process.env.ENABLE_RATE_LIMITING === "true",

  // ============================================================================
  // LOGGING CONFIGURATION
  // ============================================================================
  
  // Logging Settings
  LOG_LEVEL: process.env.LOG_LEVEL || "info", // debug, info, warn, error
  ENABLE_DETAILED_LOGGING: process.env.ENABLE_DETAILED_LOGGING === "true",
  LOG_KB_RETRIEVAL_DETAILS: process.env.LOG_KB_RETRIEVAL_DETAILS !== "false",
  LOG_EMBEDDING_GENERATION: process.env.LOG_EMBEDDING_GENERATION === "true",

  // ============================================================================
  // ALERT CONFIGURATION
  // ============================================================================
  
  // Alert Settings
  ENABLE_HIGH_RISK_ALERTS: process.env.ENABLE_HIGH_RISK_ALERTS !== "false",
  ALERT_WEBHOOK_URL: process.env.ALERT_WEBHOOK_URL || "",
  ALERT_EMAIL: process.env.ALERT_EMAIL || "",
  ENABLE_EMAIL_ALERTS: process.env.ENABLE_EMAIL_ALERTS === "true",
  ENABLE_WEBHOOK_ALERTS: process.env.ENABLE_WEBHOOK_ALERTS === "true",

  // ============================================================================
  // FEATURE FLAGS
  // ============================================================================
  
  // Advanced Features
  ENABLE_CONTEXTUAL_ANALYSIS: process.env.ENABLE_CONTEXTUAL_ANALYSIS !== "false",
  ENABLE_ADAPTIVE_THRESHOLDS: process.env.ENABLE_ADAPTIVE_THRESHOLDS === "true",
  ENABLE_EXPLAINABLE_AI: process.env.ENABLE_EXPLAINABLE_AxI !== "false",
  ENABLE_PATTERN_LEARNING: process.env.ENABLE_PATTERN_LEARNING === "true",

  // ============================================================================
  // ACCURACY MONITORING
  // ============================================================================
  
  // Metrics Collection
  ENABLE_ACCURACY_METRICS: process.env.ENABLE_ACCURACY_METRICS !== "false",
  METRICS_COLLECTION_INTERVAL: parseInt(process.env.METRICS_COLLECTION_INTERVAL || "300000", 10), // 5 minutes
  ENABLE_PERFORMANCE_MONITORING: process.env.ENABLE_PERFORMANCE_MONITORING !== "false",

  // ============================================================================
  // HELPER FUNCTIONS
  // ============================================================================
  
  /**
   * Validate required configuration
   */
  validateConfig() {
    const requiredVars = [
      'AWS_ACCESS_KEY_ID',
      'AWS_SECRET_ACCESS_KEY',
    ];

    const missing = requiredVars.filter(varName => !this[varName]);
    
    if (missing.length > 0) {
      throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
    }

    // Warn if KB is enabled but no KB ID provided
    if (this.KB_ENABLED && !this.FRAUD_KB_ID) {
      console.warn('⚠️  Warning: KB_ENABLED is true but FRAUD_KB_ID is not set. KB features will be disabled.');
      this.KB_ENABLED = false;
    }

    return true;
  },

  /**
   * Get KB configuration object
   */
  getKBConfig() {
    return {
      knowledgeBaseId: this.FRAUD_KB_ID,
      enabled: this.KB_ENABLED,
      retrievalTopK: this.KB_RETRIEVAL_TOP_K,
      relevanceThreshold: this.KB_RELEVANCE_THRESHOLD,
      useHybridSearch: this.KB_USE_HYBRID_SEARCH,
    };
  },

  /**
   * Get embedding configuration object
   */
  getEmbeddingConfig() {
    return {
      model: this.EMBEDDING_MODEL,
      dimensions: this.EMBEDDING_DIMENSIONS,
      normalize: this.EMBEDDING_NORMALIZE,
      enableCaching: this.ENABLE_SEMANTIC_CACHING,
      maxCacheSize: this.MAX_CACHE_SIZE,
    };
  },

  /**
   * Get confidence boost configuration object
   */
  getConfidenceConfig() {
    return {
      kbMatchBoost: this.KB_MATCH_BOOST,
      kbMaxBoost: this.KB_MAX_BOOST,
      highConfidencePatternBoost: this.HIGH_CONFIDENCE_PATTERN_BOOST,
      highConfidenceMaxBoost: this.HIGH_CONFIDENCE_MAX_BOOST,
      highConfidenceThreshold: this.HIGH_CONFIDENCE_THRESHOLD,
    };
  },

  /**
   * Get complete pipeline configuration
   */
  getPipelineConfig() {
    return {
      awsRegion: this.AWS_REGION,
      ...this.getKBConfig(),
      embeddingModel: this.EMBEDDING_MODEL,
      retrievalTopK: this.KB_RETRIEVAL_TOP_K,
      relevanceThreshold: this.KB_RELEVANCE_THRESHOLD,
      enableSemanticCaching: this.ENABLE_SEMANTIC_CACHING,
    };
  },

  /**
   * Get fraud detection thresholds
   */
  getThresholds() {
    return {
      high: this.HIGH_RISK_THRESHOLD,
      medium: this.MEDIUM_RISK_THRESHOLD,
      low: 0,
    };
  },

  /**
   * Print configuration summary (for debugging)
   */
  printConfigSummary() {
    console.log('\n' + '='.repeat(80));
    console.log('FRAUD DETECTION SYSTEM - CONFIGURATION SUMMARY');
    console.log('='.repeat(80));
    console.log(`Environment: ${this.NODE_ENV}`);
    console.log(`AWS Region: ${this.AWS_REGION}`);
    console.log(`Bedrock Model: ${this.BEDROCK_MODEL_ID}`);
    console.log(`\nKnowledge Base:`);
    console.log(`  Enabled: ${this.KB_ENABLED}`);
    console.log(`  KB ID: ${this.FRAUD_KB_ID || 'NOT SET'}`);
    console.log(`  Retrieval Top-K: ${this.KB_RETRIEVAL_TOP_K}`);
    console.log(`  Relevance Threshold: ${this.KB_RELEVANCE_THRESHOLD}`);
    console.log(`  Hybrid Search: ${this.KB_USE_HYBRID_SEARCH}`);
    console.log(`\nEmbeddings:`);
    console.log(`  Model: ${this.EMBEDDING_MODEL}`);
    console.log(`  Dimensions: ${this.EMBEDDING_DIMENSIONS}`);
    console.log(`  Semantic Caching: ${this.ENABLE_SEMANTIC_CACHING}`);
    console.log(`\nFraud Detection:`);
    console.log(`  High Risk Threshold: ${this.HIGH_RISK_THRESHOLD}%`);
    console.log(`  Medium Risk Threshold: ${this.MEDIUM_RISK_THRESHOLD}%`);
    console.log(`  Conversation History: ${this.CONVERSATION_HISTORY_LENGTH} messages`);
    console.log(`\nAccuracy Features:`);
    console.log(`  KB Match Boost: +${(this.KB_MATCH_BOOST * 100).toFixed(1)}% per match`);
    console.log(`  Max KB Boost: +${(this.KB_MAX_BOOST * 100).toFixed(1)}%`);
    console.log(`  High Confidence Boost: +${(this.HIGH_CONFIDENCE_PATTERN_BOOST * 100).toFixed(1)}%`);
    console.log('='.repeat(80) + '\n');
  },
};
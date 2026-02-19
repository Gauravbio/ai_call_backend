const {
  BedrockRuntimeClient,
  ConverseCommand,
} = require("@aws-sdk/client-bedrock-runtime");
const config = require("../config");

/**
 * OPTIMIZED Bedrock Scam Detection Service
 * Accepts pre-fetched KB results from pipeline to avoid duplicate KB calls
 * Analyzes ALL participants equally for fraud/scam behavior with KB-enhanced accuracy
 */
class BedrockScamDetectionService {
  constructor(roomId, userId, kbConfig = {}) {
    this.roomId = roomId;
    this.userId = userId;
    this.client = null;
    this.isActive = false;
    this.conversationHistory = [];
    this.maxHistoryLength = config.CONVERSATION_HISTORY_LENGTH || 20;
    this.analysisCount = 0;
    this.modelId = config.BEDROCK_MODEL_ID || "anthropic.claude-3-5-sonnet-20241022-v2:0";
    
    // KB is DISABLED here - pipeline handles KB retrieval
    this.kbConfig = {
      enabled: false,
      note: "KB retrieval handled by pipeline to avoid duplicate calls",
    };
    
    // Statistics
    this.stats = {
      totalAnalyses: 0,
      highRiskDetections: 0,
      mediumRiskDetections: 0,
      lowRiskDetections: 0,
      averageRiskScore: 0,
      kbEnhancedDetections: 0,
      kbAverageMatches: 0,
      lastAnalysis: null,
      accuracyMetrics: {
        kbBoostAverage: 0,
        highConfidenceDetections: 0,
      },
    };
  }

  /**
   * Initialize the Bedrock service (NO KB CLIENT - pipeline handles it)
   */
  async start() {
    try {
      console.log(`🧠 [Bedrock] Starting - Model: ${this.modelId}`);

      // Initialize Bedrock Runtime Client ONLY (no KB client needed)
      this.client = new BedrockRuntimeClient({
        region: config.AWS_REGION,
        credentials: {
          accessKeyId: config.AWS_ACCESS_KEY_ID,
          secretAccessKey: config.AWS_SECRET_ACCESS_KEY,
        },
      });

      this.isActive = true;
      console.log(`✅ [Bedrock] Initialized\n`);

      return true;
    } catch (error) {
      console.error(`❌ [Bedrock] Error starting:`, error.message);
      return false;
    }
  }

  /**
   * Add message to conversation history
   */
  addToConversation(translatedText, speakerId) {
    const message = {
      speakerId,
      text: translatedText,
      timestamp: new Date().toISOString(),
    };

    this.conversationHistory.push(message);

    // Keep only recent messages
    if (this.conversationHistory.length > this.maxHistoryLength) {
      this.conversationHistory = this.conversationHistory.slice(-this.maxHistoryLength);
    }
  }

  /**
   * OPTIMIZED: Analyze conversation using PRE-FETCHED KB results
   */
  async analyzeConversation(latestTranslatedText, speakerId, enhancementData = {}) {
    if (!this.isActive) {
      console.warn(`⚠️  [Bedrock] Service not active`);
      return null;
    }

    try {
      this.analysisCount++;
      const startTime = Date.now();

      // Build conversation context
      const conversationContext = this.buildConversationContext();

      // Use KB data provided by pipeline (NO KB CALL HERE)
      const kbData = enhancementData.kbContext || {
        results: [],
        totalRetrieved: 0,
        relevantMatches: 0,
        patterns: [],
        kbContext: "",
      };

      const kbEnhanced = kbData.relevantMatches > 0;
      
      if (kbEnhanced) {
        this.stats.kbEnhancedDetections++;
      }

      // Create the enhanced analysis prompt
      const systemPrompt = this.buildEnhancedSystemPrompt(kbData);
      const userPrompt = this.buildUserPrompt(conversationContext, latestTranslatedText, speakerId, kbData);

      // Prepare the Converse API request
      const conversationMessages = [
        {
          role: "user",
          content: [{ text: userPrompt }],
        },
      ];

      const command = new ConverseCommand({
        modelId: this.modelId,
        messages: conversationMessages,
        system: [{ text: systemPrompt }],
        inferenceConfig: {
          maxTokens: config.BEDROCK_MAX_TOKENS || 1500,
          temperature: config.BEDROCK_TEMPERATURE || 0.2,
          topP: 0.9,
        },
      });

      // Execute the analysis
      const response = await this.client.send(command);
      const duration = Date.now() - startTime;

      // Extract the response text
      const responseText = response.output.message.content[0].text;

      // Parse JSON response
      let analysisResult = this.parseAnalysisResponse(responseText);

      // Calculate KB-enhanced confidence
      const confidence = this.calculateConfidence(
        analysisResult.fraudScore || 0,
        kbData.relevantMatches,
        kbData.patterns
      );

      // Validate and ensure all required fields
      const validatedResult = {
        summary: analysisResult.summary || "No summary available",
        fraudScore: Math.min(100, Math.max(0, analysisResult.fraudScore || 0)),
        riskLevel: this.determineRiskLevel(confidence.final * 100),
        redFlags: Array.isArray(analysisResult.redFlags) ? analysisResult.redFlags : [],
        reasoning: analysisResult.reasoning || "No reasoning provided",
        matchedPatterns: Array.isArray(analysisResult.matchedPatterns) ? analysisResult.matchedPatterns : [],
        kbPatterns: kbData.patterns.map(p => p.type),
        kbEnhanced: kbEnhanced,
        kbMatches: kbData.relevantMatches,
        kbTotalRetrieved: kbData.totalRetrieved,
        confidence: confidence,
        timestamp: new Date().toISOString(),
        duration: duration,
        analysisCount: this.analysisCount,
        speakerId: speakerId,
        message: latestTranslatedText,
        roomId: this.roomId,
      };

      // Update statistics
      this.updateStats(validatedResult);

      // Log the analysis result (only HIGH/MEDIUM)
      this.logAnalysisResult(validatedResult);

      this.stats.lastAnalysis = validatedResult;

      return validatedResult;

    } catch (error) {
      console.error(`❌ [Bedrock] Analysis error:`, error.message);
      return null;
    }
  }

  /**
   * Parse Claude's JSON response with error handling
   */
  parseAnalysisResponse(responseText) {
    try {
      // Try to extract JSON from response
      const jsonMatch = responseText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      } else {
        throw new Error("No JSON found in response");
      }
    } catch (parseError) {
      console.error(`❌ [Bedrock] Failed to parse JSON:`, parseError.message);
      
      // Return safe default
      return {
        summary: "Unable to analyze conversation - JSON parsing failed",
        fraudScore: 0,
        riskLevel: "LOW",
        redFlags: [],
        reasoning: `Analysis parsing error: ${parseError.message}`,
        matchedPatterns: [],
      };
    }
  }

  /**
   * Build enhanced system prompt with KB context
   */
  buildEnhancedSystemPrompt(kbData) {
    const kbStatus = kbData.relevantMatches > 0
      ? `enhanced by a Knowledge Base with ${kbData.relevantMatches} highly relevant fraud patterns`
      : "operating without Knowledge Base enhancement";

    const basePrompt = `You are an advanced fraud detection AI assistant that analyzes conversations for potential scam or fraudulent behavior. You analyze ALL participants equally - anyone in the conversation could be attempting fraud.

Your analysis is ${kbStatus}.

Your task is to analyze the LATEST message and provide:

1. A brief summary of what the speaker is trying to do (2-3 sentences)
2. A fraud probability score (0-100) where:
   - 0-30: Low risk (normal conversation)
   - 31-80: Medium risk (some concerning elements)
   - 81-100: High risk (likely fraud/scam attempt)

${kbData.relevantMatches > 0 ? `
CRITICAL KB GUIDANCE:
The Knowledge Base has identified ${kbData.relevantMatches} highly relevant fraud patterns for this conversation:
${kbData.patterns.map((p, i) => `${i + 1}. ${p.type} (${(p.confidence * 100).toFixed(1)}% relevance)`).join('\n')}

When KB patterns show high relevance (>70%), you should:
- Significantly increase your fraud score (typically 70-95%)
- Reference specific KB patterns in your reasoning
- Consider multiple KB matches as strong cumulative evidence
- Default to HIGH risk if 3+ high-confidence patterns match
` : ''}

CRITICAL FRAUD INDICATORS to detect:
- Money requests (gift cards, wire transfers, cryptocurrency, cash, unusual payment methods)
- Urgency or pressure tactics ("act now", "limited time", "today only")
- Authority impersonation (government, bank, tech support, police, IRS, family member)
- Secrecy requests ("don't tell anyone", "keep this between us")
- Too-good-to-be-true offers (prizes, inheritances, guaranteed returns)
- Personal information requests (SSN, PIN, passwords, OTP codes, bank details)
- Investment opportunities with guaranteed returns or no risk
- Threatening language ("arrest", "lawsuit", "account frozen")
- Romantic advances followed by financial requests
- Remote access requests (TeamViewer, AnyDesk)
- Fake emergencies ("grandchild in jail", "stranded abroad")
- Lottery/sweepstakes scams
- Phishing attempts
- Charity scams

KNOWN FRAUD PATTERNS:
1. IRS/Tax Scam - Back taxes with arrest threats
2. Tech Support - Virus/malware with remote access request
3. Grandparent Scam - Family emergency needing money
4. Romance Scam - Online relationship then financial request
5. Prize/Lottery Scam - Won prize, pay fees first
6. Bank Impersonation - Account compromised, verify details
7. Gift Card Scam - ANY gift card payment (NEVER legitimate)
8. Investment Fraud - Guaranteed returns, no risk
9. Charity Fraud - Fake charities after disasters
10. Employment Scam - Pay upfront for job/training

Analyze the conversation objectively - BOTH participants can exhibit fraudulent behavior.

IMPORTANT: Respond with ONLY valid JSON. No markdown, no explanations.
Ensure all arrays are properly formatted with commas between elements.

Respond ONLY with valid JSON in this exact format:
{
  "summary": "Brief summary of what the speaker is attempting",
  "fraudScore": <number between 0-100>,
  "riskLevel": "<LOW|MEDIUM|HIGH>",
  "redFlags": ["list", "of", "specific", "fraud", "indicators"],
  "matchedPatterns": ["list", "of", "matched", "fraud", "patterns"]
}`;

    return basePrompt;
  }

  /**
   * Build user prompt with conversation context and KB data
   */
  buildUserPrompt(conversationContext, latestMessage, speakerId, kbData) {
    let prompt = `Analyze this conversation for potential fraud or scam behavior:

${conversationContext}

Latest message from Speaker ${speakerId}: "${latestMessage}"`;

    // Add KB context if available
    if (kbData.kbContext && kbData.kbContext.length > 0) {
      prompt += kbData.kbContext;
      prompt += `

IMPORTANT: The Knowledge Base patterns above are highly relevant to this conversation. Use them to enhance your analysis and adjust your fraud score accordingly. `;

    }

    prompt += `

Provide your fraud analysis in the specified JSON format.`;

    return prompt;
  }

  /**
   * Calculate confidence with KB boost using config values
   */
  calculateConfidence(baseFraudScore, kbMatches, kbPatterns) {
    const baseConfidence = baseFraudScore / 100;
    
    // KB boost calculation using config
    let kbBoost = 0;
    if (kbMatches > 0) {
      // Base boost from number of matches
      const matchBoost = Math.min(
        kbMatches * (config.KB_MATCH_BOOST || 0.08),
        config.KB_MAX_BOOST || 0.25
      );
      
      // Additional boost from high-confidence patterns
      const highConfidencePatterns = kbPatterns.filter(
        p => p.confidence >= (config.HIGH_CONFIDENCE_THRESHOLD || 0.85)
      );
      const highConfidenceBoost = Math.min(
        highConfidencePatterns.length * (config.HIGH_CONFIDENCE_PATTERN_BOOST || 0.05),
        config.HIGH_CONFIDENCE_MAX_BOOST || 0.15
      );
      
      kbBoost = matchBoost + highConfidenceBoost;
    }
    
    const finalConfidence = Math.min(baseConfidence + kbBoost, 1.0);
    
    // Update accuracy metrics
    const totalAnalyses = this.stats.totalAnalyses + 1;
    const prevBoostAvg = this.stats.accuracyMetrics.kbBoostAverage * (totalAnalyses - 1);
    this.stats.accuracyMetrics.kbBoostAverage = (prevBoostAvg + kbBoost) / totalAnalyses;
    
    if (finalConfidence >= (config.HIGH_CONFIDENCE_THRESHOLD || 0.85)) {
      this.stats.accuracyMetrics.highConfidenceDetections++;
    }
    
    // Update KB match statistics
    if (kbMatches > 0) {
      const prevAvg = this.stats.kbAverageMatches * (this.stats.kbEnhancedDetections - 1);
      this.stats.kbAverageMatches = (prevAvg + kbMatches) / this.stats.kbEnhancedDetections;
    }
    
    return {
      base: baseConfidence,
      kbBoost: kbBoost,
      final: finalConfidence,
      explanation: `Base: ${(baseConfidence * 100).toFixed(1)}% + KB boost: ${(kbBoost * 100).toFixed(1)}% = ${(finalConfidence * 100).toFixed(1)}%`,
      kbMatches: kbMatches,
    };
  }

  /**
   * Determine risk level based on final confidence score
   */
  determineRiskLevel(finalScore) {
    const highThreshold = config.HIGH_RISK_THRESHOLD || 81;
    const mediumThreshold = config.MEDIUM_RISK_THRESHOLD || 31;
    
    if (finalScore >= highThreshold) return "HIGH";
    if (finalScore >= mediumThreshold) return "MEDIUM";
    return "LOW";
  }

  /**
   * Build conversation context
   */
  buildConversationContext() {
    if (this.conversationHistory.length === 0) {
      return "No previous conversation history.";
    }

    const context = this.conversationHistory
      .map((msg, index) => {
        return `[Message ${index + 1}] Speaker ${msg.speakerId}: "${msg.text}"`;
      })
      .join('\n');

    return context;
  }

  /**
   * Log analysis result - ONLY for HIGH and MEDIUM risk
   */
  logAnalysisResult(result) {
    if (result.riskLevel === "HIGH") {
      console.log(`\n${'🚨'.repeat(40)}`);
      console.log(`🚨 [HIGH FRAUD RISK DETECTED] 🚨`);
      console.log(`${'🚨'.repeat(40)}`);
      console.log(`   Speaker: ${result.speakerId}`);
      console.log(`   Fraud Score: ${result.fraudScore}%`);
      console.log(`   Confidence: ${(result.confidence.final * 100).toFixed(1)}%`);
      console.log(`   KB Enhanced: ${result.kbEnhanced ? "YES" : "NO"}`);
      if (result.kbEnhanced) {
        console.log(`   KB Matches: ${result.kbMatches} patterns`);
        console.log(`   KB Patterns: ${result.kbPatterns.slice(0, 5).join(', ')}${result.kbPatterns.length > 5 ? '...' : ''}`);
      }
      console.log(`   Message: "${result.message.substring(0, 100)}${result.message.length > 100 ? '...' : ''}"`);
      console.log(`   Summary: ${result.summary}`);
      if (result.redFlags.length > 0) {
        console.log(`   Red Flags: ${result.redFlags.join(', ')}`);
      }
      if (result.matchedPatterns.length > 0) {
        console.log(`   Matched Patterns: ${result.matchedPatterns.join(', ')}`);
      }
      console.log(`   Reasoning: ${result.reasoning.substring(0, 200)}${result.reasoning.length > 200 ? '...' : ''}`);
      console.log(`${'🚨'.repeat(40)}\n`);
    } else if (result.riskLevel === "MEDIUM") {
      console.log(`\n⚠️  [MEDIUM FRAUD RISK DETECTED]`);
      console.log(`   Speaker: ${result.speakerId}`);
      console.log(`   Fraud Score: ${result.fraudScore}%`);
      console.log(`   Confidence: ${(result.confidence.final * 100).toFixed(1)}%`);
      console.log(`   KB Enhanced: ${result.kbEnhanced ? "YES" : "NO"}`);
      if (result.kbEnhanced) {
        console.log(`   KB Matches: ${result.kbMatches}`);
      }
      console.log(`   Message: "${result.message.substring(0, 100)}${result.message.length > 100 ? '...' : ''}"`);
      console.log(`   Summary: ${result.summary}`);
      if (result.redFlags.length > 0) {
        console.log(`   Red Flags: ${result.redFlags.join(', ')}`);
      }
      console.log();
    }
    // LOW risk - no logging
  }

  /**
   * Update statistics
   */
  updateStats(result) {
    this.stats.totalAnalyses++;

    if (result.riskLevel === "HIGH") {
      this.stats.highRiskDetections++;
    } else if (result.riskLevel === "MEDIUM") {
      this.stats.mediumRiskDetections++;
    } else {
      this.stats.lowRiskDetections++;
    }

    // Calculate rolling average
    const prevTotal = this.stats.averageRiskScore * (this.stats.totalAnalyses - 1);
    this.stats.averageRiskScore = (prevTotal + result.fraudScore) / this.stats.totalAnalyses;
  }

  /**
   * Get comprehensive service statistics
   */
  getStats() {
    const kbUtilizationRate = this.stats.totalAnalyses > 0
      ? (this.stats.kbEnhancedDetections / this.stats.totalAnalyses) * 100
      : 0;

    const highConfidenceRate = this.stats.totalAnalyses > 0
      ? (this.stats.accuracyMetrics.highConfidenceDetections / this.stats.totalAnalyses) * 100
      : 0;

    return {
      userId: this.userId,
      roomId: this.roomId,
      isActive: this.isActive,
      conversationHistoryLength: this.conversationHistory.length,
      analysisCount: this.analysisCount,
      stats: {
        ...this.stats,
        averageRiskScore: Math.round(this.stats.averageRiskScore * 100) / 100,
        kbAverageMatches: Math.round(this.stats.kbAverageMatches * 100) / 100,
        kbUtilizationRate: Math.round(kbUtilizationRate * 100) / 100,
        highConfidenceRate: Math.round(highConfidenceRate * 100) / 100,
        averageKbBoost: Math.round(this.stats.accuracyMetrics.kbBoostAverage * 10000) / 100,
      },
      kbConfig: {
        enabled: false,
        note: "KB retrieval handled by pipeline to avoid duplicate calls",
      },
    };
  }

  /**
   * Clear conversation history
   */
  clearHistory() {
    this.conversationHistory = [];
  }

  /**
   * Reset conversation and statistics (for user dismissing alarm)
   */
  resetConversation() {
    const previousStats = { ...this.stats };
    
    this.conversationHistory = [];
    this.stats = {
      totalAnalyses: 0,
      highRiskDetections: 0,
      mediumRiskDetections: 0,
      lowRiskDetections: 0,
      averageRiskScore: 0,
      kbEnhancedDetections: 0,
      kbAverageMatches: 0,
      lastAnalysis: null,
      accuracyMetrics: {
        kbBoostAverage: 0,
        highConfidenceDetections: 0,
      },
    };
    
    console.log(`\n🔄 [Bedrock] Conversation reset for user ${this.userId}`);
    console.log(`   Previous stats - Analyses: ${previousStats.totalAnalyses}, High Risk: ${previousStats.highRiskDetections}`);
    
    return {
      success: true,
      message: "Conversation history and statistics reset",
      previousStats: previousStats,
    };
  }

  /**
   * Stop the service and cleanup
   */
  async stop() {
    try {
      this.isActive = false;
      this.client = null;

      console.log(`\n⏹️  [Bedrock] Stopped`);
      console.log(`   Total analyses: ${this.analysisCount}`);
      console.log(`   High risk: ${this.stats.highRiskDetections}`);
      console.log(`   Medium risk: ${this.stats.mediumRiskDetections}`);
      console.log(`   Low risk: ${this.stats.lowRiskDetections}`);
      if (this.stats.kbEnhancedDetections > 0) {
        console.log(`   KB Enhanced: ${this.stats.kbEnhancedDetections}`);
        console.log(`   Avg KB Matches: ${this.stats.kbAverageMatches.toFixed(2)}`);
      }
    } catch (error) {
      console.error(`❌ [Bedrock] Error stopping:`, error.message);
    }
  }
}

module.exports = { BedrockScamDetectionService };
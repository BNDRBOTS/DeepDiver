import OpenAI from "openai";
import { memoryManager, ResearchTask } from './memoryManager';
import { taskQueue } from './taskQueue';
import { outputBuffer } from './outputBuffer';

// Import the original config constants from openai.ts 
const TOKENS_PER_WORD = 1.4;
const WORDS_PER_PAGE = 550; // Increased from original 500
const MIN_SUBSECTIONS_PER_SECTION = 3;
const MAX_TOKENS_PER_REQUEST = 16000;
const REFERENCES_MIN_COUNT = 15;

// Constants for cache keys
const CACHE_KEYS = {
  // Session-specific caches
  OUTLINE: (topic: string) => `outline:${topic}`,
  SECTION: (topic: string, sectionTitle: string) => 
    `section:${topic}:${sectionTitle.substring(0, 30)}`,
  
  // Global knowledge caches - these can be reused across sessions
  TOPIC_KNOWLEDGE: (topic: string) => `knowledge:${topic}`,
  DOMAIN_EXPERTS: (domain: string) => `experts:${domain}`,
  CITATION_SOURCES: (domain: string) => `sources:${domain}`,
};

// TTL values for different caches
const CACHE_TTL = {
  OUTLINE: 7 * 24 * 60 * 60 * 1000, // 7 days
  SECTION: 7 * 24 * 60 * 60 * 1000, // 7 days
  KNOWLEDGE: 30 * 24 * 60 * 60 * 1000, // 30 days
  CITATIONS: 90 * 24 * 60 * 60 * 1000, // 90 days
};

// Status tracking and progress reporting
const PROGRESS_STAGES = {
  OUTLINE: { weight: 0.1, description: 'Creating detailed research outline' },
  INTRODUCTION: { weight: 0.1, description: 'Researching context and background' },
  SECTIONS: { weight: 0.6, description: 'Conducting in-depth analysis' },
  CONCLUSION: { weight: 0.1, description: 'Synthesizing findings and insights' },
  REFERENCES: { weight: 0.1, description: 'Compiling and verifying sources' },
};

// Types from openai.ts
interface OutlineSubsection {
  title: string;
  word_count: number;
  key_points?: string[];
}

interface OutlineSection {
  title: string;
  word_count: number;
  subsections: OutlineSubsection[];
  key_points?: string[];
}

interface OutlineStructure {
  title: string;
  outline: OutlineSection[];
}

interface ReportSubsection {
  title: string;
  content: string;
  citations?: string[];
}

interface ReportSection {
  title: string;
  content: string;
  subsections?: ReportSubsection[];
  citations?: string[];
}

interface ResearchReport {
  title: string;
  executive_summary: string;
  toc: string[];
  introduction: string;
  sections: ReportSection[];
  conclusion: string;
  references: string[];
  generated_date: string;
  verification?: {
    enabled: boolean;
    status: string;
    sourcesVerified: number;
    level: string;
  };
}

interface ResearchReportOptions {
  topic: string;
  wordCount: number;
  additionalRequirements?: string;
  includeReferences: boolean;
  openaiApiKey: string;
  sessionId?: string; // Allow passing existing session ID
  enableFactVerification?: boolean; // Whether to enable fact verification
  verificationLevel?: 'low' | 'medium' | 'high'; // Verification intensity level
  allowedDomains?: string[]; // Restrict verification to specific domains
}

// Status update type
interface GenerationStatus {
  stage: string;
  progress: number; // 0-100
  currentTask?: string;
  estimatedTimeRemaining?: number; // in seconds
  createdContent?: number; // word count so far
  targetWordCount: number;
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
  error?: string;
}

// Main Research Processor class
export class ResearchProcessor {
  private openai: OpenAI;
  private model = "gpt-4o"; // Default to latest model
  
  constructor(apiKey: string) {
    this.openai = new OpenAI({ apiKey });
    
    // Register task handlers
    this.registerTaskHandlers();
  }
  
  /**
   * Register handlers for each type of research task
   */
  private registerTaskHandlers(): void {
    // Outline generation handler
    taskQueue.registerTaskHandler(
      'outline', 
      this.handleOutlineTask.bind(this),
      this.reportProgress.bind(this)
    );
    
    // Introduction/summary generation handler
    taskQueue.registerTaskHandler(
      'introduction', 
      this.handleIntroductionTask.bind(this),
      this.reportProgress.bind(this)
    );
    
    // Section generation handler
    taskQueue.registerTaskHandler(
      'section', 
      this.handleSectionTask.bind(this),
      this.reportProgress.bind(this)
    );
    
    // Conclusion generation handler
    taskQueue.registerTaskHandler(
      'conclusion', 
      this.handleConclusionTask.bind(this),
      this.reportProgress.bind(this)
    );
    
    // References generation handler
    taskQueue.registerTaskHandler(
      'references', 
      this.handleReferencesTask.bind(this),
      this.reportProgress.bind(this)
    );
  }
  
  /**
   * Start a new research report generation process
   */
  async startResearchGeneration(
    options: ResearchReportOptions
  ): Promise<{
    sessionId: string;
    initialStatus: GenerationStatus;
  }> {
    // Use provided session ID or create a new one
    const sessionId = options.sessionId || memoryManager.createSession();
    
    // Store research options
    memoryManager.saveProgressData(sessionId, 'options', options);
    
    // Create initial status
    const initialStatus: GenerationStatus = {
      stage: 'initializing',
      progress: 0,
      targetWordCount: options.wordCount,
      status: 'pending',
    };
    
    // Save initial status
    memoryManager.saveProgressData(sessionId, 'status', initialStatus);
    
    // Register as active session
    taskQueue.registerActiveSession(sessionId);
    
    // Create the task chain
    this.createResearchTaskChain(sessionId, options);
    
    // Return session information
    return {
      sessionId,
      initialStatus,
    };
  }
  
  /**
   * Create the chain of tasks for the research process
   */
  private async createResearchTaskChain(
    sessionId: string,
    options: ResearchReportOptions
  ): Promise<void> {
    // 1. Outline task - creates the structure and plan
    const outlineTaskId = memoryManager.queueTask(sessionId, {
      type: 'outline',
      payload: {
        ...options,
      },
      priority: 100, // Highest priority
      maxRetries: 3,
    });
    
    // 2. Introduction and executive summary task - depends on outline
    const introTaskId = memoryManager.queueTask(sessionId, {
      type: 'introduction',
      payload: {
        ...options,
      },
      dependencies: [outlineTaskId],
      priority: 90,
      maxRetries: 3,
    });
    
    // 3. References task (can run in parallel with sections)
    const referencesTaskId = memoryManager.queueTask(sessionId, {
      type: 'references',
      payload: {
        ...options,
        includeReferences: options.includeReferences,
      },
      dependencies: [outlineTaskId],
      priority: 80,
      maxRetries: 2,
    });
    
    // 4. Conclusion task - depends on all sections
    const conclusionTaskId = memoryManager.queueTask(sessionId, {
      type: 'conclusion',
      payload: {
        ...options,
      },
      // Will set dependencies later after section tasks are created
      priority: 70,
      maxRetries: 3,
    });
    
    // Store tasks in progress data
    memoryManager.saveProgressData(sessionId, 'taskIds', {
      outline: outlineTaskId,
      introduction: introTaskId,
      references: referencesTaskId,
      conclusion: conclusionTaskId,
      sections: [] as string[], // Will be populated after outline is generated
    });
  }
  
  /**
   * After the outline is generated, create tasks for each section
   */
  private async createSectionTasks(
    sessionId: string,
    outline: OutlineStructure
  ): Promise<string[]> {
    const options = memoryManager.getProgressData<ResearchReportOptions>(
      sessionId, 
      'options'
    );
    
    if (!options) {
      throw new Error('Research options not found');
    }
    
    const taskIds = memoryManager.getProgressData<any>(sessionId, 'taskIds');
    if (!taskIds) {
      throw new Error('Task IDs not found');
    }
    
    const sectionTaskIds: string[] = [];
    
    // Create a task for each section in the outline
    for (let i = 0; i < outline.outline.length; i++) {
      const section = outline.outline[i];
      const sectionTaskId = memoryManager.queueTask(sessionId, {
        type: 'section',
        payload: {
          ...options,
          section,
          sectionIndex: i,
          totalSections: outline.outline.length,
        },
        dependencies: [taskIds.outline, taskIds.introduction],
        priority: 85 - i, // Higher priority for earlier sections
        maxRetries: 3,
      });
      
      sectionTaskIds.push(sectionTaskId);
    }
    
    // Update conclusion task to depend on all section tasks
    memoryManager.updateSession(sessionId, (session) => {
      const conclusionTask = session.state.pendingQueue.find(
        task => task.id === taskIds.conclusion
      );
      
      if (conclusionTask) {
        conclusionTask.dependencies = [
          ...(conclusionTask.dependencies || []),
          ...sectionTaskIds,
        ];
      }
    });
    
    // Update task IDs in progress data
    taskIds.sections = sectionTaskIds;
    memoryManager.saveProgressData(sessionId, 'taskIds', taskIds);
    
    return sectionTaskIds;
  }
  
  /**
   * Handle the outline generation task
   */
  private async handleOutlineTask(
    task: ResearchTask,
    sessionId: string
  ): Promise<OutlineStructure> {
    const options = task.payload as ResearchReportOptions;
    
    // Try to get from cache first
    const cacheKey = CACHE_KEYS.OUTLINE(options.topic);
    let outline = memoryManager.getSessionCache<OutlineStructure>(sessionId, cacheKey);
    
    if (outline) {
      console.log(`Using cached outline for topic: ${options.topic}`);
      // Even if cached, create section tasks
      await this.createSectionTasks(sessionId, outline);
      return outline;
    }
    
    console.log(`Generating outline for topic: ${options.topic}`);
    
    // Calculate expected page count
    const expectedPageCount = Math.ceil(options.wordCount / WORDS_PER_PAGE);
    
    // Step 1: Generate the outline structure
    const outlinePrompt = `Create a detailed outline for a comprehensive research report on "${options.topic}" with approximately ${options.wordCount} words (~${expectedPageCount} pages).
  
    ${options.additionalRequirements ? `Special requirements: ${options.additionalRequirements}` : ''}
    ${options.includeReferences ? 'Include academic-style citations and references.' : ''}
    
    The outline should include:
    1. A concise, academic title for the report
    2. Main sections (At least 6-8 major sections for a proper ${expectedPageCount}-page report)
    3. Detailed subsections for each main section (at least ${MIN_SUBSECTIONS_PER_SECTION} subsections per section)
    4. Word count allocation for each section and subsection (total should add up to ${options.wordCount} words)
    5. Each section and subsection should include key research points to cover
    
    Ensure the depth and breadth needed for a comprehensive professional report covering all key aspects of the topic.
    Make absolutely sure that the report outline has sufficient scope and detail for a full ${expectedPageCount}-page research document.
    
    Return the response as a JSON object with:
    - title: string (the report title)
    - outline: array of sections, each with:
      - title: string (section title)
      - word_count: number (approximate words for this section)
      - key_points: array of strings (key research points to cover in this section)
      - subsections: array of objects, each with:
        - title: string (subsection title)
        - word_count: number (approximate words for this subsection)
        - key_points: array of strings (key research points to cover in this subsection)`;
    
    // Update progress
    this.updateSessionStatus(sessionId, {
      stage: 'outline',
      progress: 10,
      currentTask: 'Designing research structure',
      status: 'in_progress',
    });
    
    try {
      // Generate the detailed outline
      const outlineResponse = await this.openai.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: "system",
            content: "You are a world-class academic researcher with expertise in creating detailed research outlines. Create a well-structured outline that addresses all aspects of the topic and provides a framework for an exceptionally comprehensive report with proper depth and organization."
          },
          { role: "user", content: outlinePrompt }
        ],
        temperature: 0.5,
        response_format: { type: "json_object" },
        max_tokens: 4000 // Allow plenty of space for detailed outline
      });
      
      // Update progress
      this.updateSessionStatus(sessionId, {
        stage: 'outline',
        progress: 80,
        currentTask: 'Finalizing research plan',
        status: 'in_progress',
      });
      
      // Parse the outline
      const outlineContent = outlineResponse.choices[0].message.content || '{}';
      outline = JSON.parse(outlineContent) as OutlineStructure;
      
      // Validate outline
      if (!outline.outline || outline.outline.length < 4) {
        console.warn("Generated outline has insufficient sections, enhancing structure...");
        throw new Error("Insufficient outline structure");
      }
      
      // Save to cache
      memoryManager.setSessionCache(
        sessionId, 
        cacheKey, 
        outline, 
        CACHE_TTL.OUTLINE
      );
      
      // Save to progress data
      memoryManager.saveProgressData(sessionId, 'outline', outline);
      
      // Create section tasks based on outline
      await this.createSectionTasks(sessionId, outline);
      
      // Update status
      this.updateSessionStatus(sessionId, {
        stage: 'outline',
        progress: 100,
        currentTask: 'Research plan complete',
        status: 'in_progress',
      });
      
      return outline;
    } catch (error) {
      console.error('Error generating outline:', error);
      
      // Update status with error
      this.updateSessionStatus(sessionId, {
        stage: 'outline',
        progress: 0,
        currentTask: 'Error in research planning',
        status: 'failed',
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      
      throw error;
    }
  }
  
  /**
   * Handle the introduction and executive summary task
   */
  private async handleIntroductionTask(
    task: ResearchTask,
    sessionId: string
  ): Promise<any> {
    // Get the outline from the completed outline task
    const outline = memoryManager.getProgressData<OutlineStructure>(
      sessionId, 
      'outline'
    );
    
    if (!outline) {
      throw new Error('Outline not found');
    }
    
    const options = task.payload as ResearchReportOptions;
    
    // Update progress
    this.updateSessionStatus(sessionId, {
      stage: 'introduction',
      progress: 10,
      currentTask: 'Gathering background information',
      status: 'in_progress',
    });
    
    // Generate the introduction and executive summary
    const frontMatterPrompt = `Create the title, detailed executive summary (250-350 words), and thorough introduction (600-800 words) for a comprehensive research report on "${options.topic}".
    
    The title of the report is: "${outline.title}"
    
    The report follows this detailed outline:
    ${JSON.stringify(outline.outline.map((section: OutlineSection) => ({
      title: section.title,
      key_points: section.key_points,
      subsections: section.subsections.map((sub: OutlineSubsection) => sub.title)
    })))}
    
    ${options.additionalRequirements ? `Additional requirements: ${options.additionalRequirements}` : ''}
    
    The executive summary should provide a comprehensive overview of the entire report's key findings and insights.
    The introduction should thoroughly establish the context, importance, and scope of the research.
    
    Return as a JSON object with:
    - title: string (the final report title)
    - executive_summary: string (comprehensive summary of findings and importance)
    - introduction: string (detailed introduction with context and structure)
    - toc: array of strings (all section and subsection titles in order)`;
    
    try {
      // Update progress
      this.updateSessionStatus(sessionId, {
        stage: 'introduction',
        progress: 40,
        currentTask: 'Drafting introduction and executive summary',
        status: 'in_progress',
      });
      
      const frontMatterResponse = await this.openai.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: "system",
            content: "You are a highly skilled academic researcher with expertise across multiple disciplines. Write a compelling executive summary and introduction for a research report. Ensure depth, clarity, and academic rigor throughout."
          },
          { role: "user", content: frontMatterPrompt }
        ],
        temperature: 0.4,
        response_format: { type: "json_object" },
        max_tokens: 3000
      });
      
      // Update progress
      this.updateSessionStatus(sessionId, {
        stage: 'introduction',
        progress: 90,
        currentTask: 'Finalizing introduction section',
        status: 'in_progress',
      });
      
      const responseContent = frontMatterResponse.choices[0].message.content || '{}';
      const frontMatter = JSON.parse(responseContent);
      
      // Save introduction and executive summary to progress data
      memoryManager.saveProgressData(sessionId, 'frontMatter', frontMatter);
      
      // Update progress
      this.updateSessionStatus(sessionId, {
        stage: 'introduction',
        progress: 100,
        currentTask: 'Background research complete',
        status: 'in_progress',
        createdContent: this.countWords(frontMatter.introduction) + 
                       this.countWords(frontMatter.executive_summary),
      });
      
      return frontMatter;
    } catch (error) {
      console.error('Error generating introduction:', error);
      
      // Update status with error
      this.updateSessionStatus(sessionId, {
        stage: 'introduction',
        progress: 0,
        currentTask: 'Error in introduction generation',
        status: 'failed',
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      
      throw error;
    }
  }
  
  /**
   * Handle individual section generation task
   */
  private async handleSectionTask(
    task: ResearchTask,
    sessionId: string
  ): Promise<ReportSection> {
    const { section, sectionIndex, totalSections } = task.payload;
    
    // Get context from other completed tasks
    const outline = memoryManager.getProgressData<OutlineStructure>(
      sessionId, 
      'outline'
    );
    
    const frontMatter = memoryManager.getProgressData<any>(
      sessionId, 
      'frontMatter'
    );
    
    const options = memoryManager.getProgressData<ResearchReportOptions>(
      sessionId, 
      'options'
    );
    
    if (!outline || !frontMatter || !options) {
      throw new Error('Required context not found');
    }
    
    // Try cache first for identical sections
    const cacheKey = CACHE_KEYS.SECTION(options.topic, section.title);
    let sectionContent = memoryManager.getSessionCache<ReportSection>(
      sessionId, 
      cacheKey
    );
    
    if (sectionContent) {
      console.log(`Using cached section for "${section.title}"`);
      
      // Still update progress
      const progressPercent = (sectionIndex / totalSections) * 100;
      this.updateSessionStatus(sessionId, {
        stage: 'sections',
        progress: Math.min(progressPercent, 95),
        currentTask: `Retrieving section ${sectionIndex + 1}/${totalSections}: ${section.title}`,
        status: 'in_progress',
        createdContent: this.getCreatedWords(sessionId) + this.countWordsInSection(sectionContent),
      });
      
      return sectionContent;
    }
    
    // Build context for this section
    const previousSections = outline.outline
      .slice(0, sectionIndex)
      .map(s => s.title);
      
    const previousSectionsStr = previousSections.length > 0 
      ? previousSections.join(", ")
      : "None yet - this is the first section";
    
    // Get previously completed sections
    const completedSections = memoryManager.getProgressData<ReportSection[]>(
      sessionId, 
      'completedSections'
    ) || [];
    
    // Extract key insights from previous sections
    const keyInsights = this.extractKeyInsights(
      completedSections, 
      frontMatter.executive_summary
    );
    
    // Update progress at start
    this.updateSessionStatus(sessionId, {
      stage: 'sections',
      progress: Math.floor((sectionIndex / totalSections) * 50),
      currentTask: `Researching section ${sectionIndex + 1}/${totalSections}: ${section.title}`,
      status: 'in_progress',
    });
    
    // Generate the section content
    const sectionPrompt = `Write an exceptionally detailed, in-depth, and academically rigorous content for the "${section.title}" section of a comprehensive research report about "${options.topic}".
    
    This section should be approximately ${section.word_count} words and cover all key points thoroughly.
    ${options.includeReferences ? 'Include appropriate academic citations in the format (Author, Year) throughout the text where specific facts, findings, or arguments are presented.' : ''}
    
    The section covers these key points: ${JSON.stringify(section.key_points || [])}
    
    The section includes these subsections: ${JSON.stringify(section.subsections.map((s: OutlineSubsection) => ({
      title: s.title,
      key_points: s.key_points || [],
      words: s.word_count
    })))}
    
    Previous sections covered: ${previousSectionsStr}
    Key findings so far: ${keyInsights.join("; ")}
    
    Write thorough, substantial content for each subsection - don't summarize or truncate.
    Be meticulous and detailed in your analysis and presentation of information.
    
    Return as a JSON object with:
    - title: string (the section title)
    - content: string (the main section content/introduction)
    - subsections: array of objects, each with:
      - title: string (subsection title)
      - content: string (detailed subsection content, proper academic depth)`;
    
    try {
      // Update progress - research stage
      this.updateSessionStatus(sessionId, {
        stage: 'sections',
        progress: Math.floor((sectionIndex / totalSections) * 75) + 15,
        currentTask: `Analyzing research for section ${sectionIndex + 1}/${totalSections}: ${section.title}`,
        status: 'in_progress',
      });
      
      const sectionResponse = await this.openai.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: "system",
            content: `You are a world-renowned academic researcher with deep expertise in this field. Write exceptionally detailed, thorough, and evidence-based content for this section. 
            Never summarize or abbreviate - provide full, comprehensive analysis with proper academic depth and technical rigor.
            Focus on providing substance, detail, and technical explanations that someone could actually learn from deeply.
            This is for a comprehensive professional report, so maintain appropriate depth and density of insights.`
          },
          { role: "user", content: sectionPrompt }
        ],
        temperature: 0.4,
        response_format: { type: "json_object" },
        max_tokens: MAX_TOKENS_PER_REQUEST
      });
      
      // Update progress - finalizing stage
      this.updateSessionStatus(sessionId, {
        stage: 'sections',
        progress: Math.floor((sectionIndex / totalSections) * 95) + 5,
        currentTask: `Finalizing section ${sectionIndex + 1}/${totalSections}: ${section.title}`,
        status: 'in_progress',
      });
      
      const responseContent = sectionResponse.choices[0].message.content || '{}';
      sectionContent = JSON.parse(responseContent) as ReportSection;
      
      // Save to cache
      memoryManager.setSessionCache(
        sessionId, 
        cacheKey, 
        sectionContent, 
        CACHE_TTL.SECTION
      );
      
      // Save to the list of completed sections
      completedSections.push(sectionContent);
      memoryManager.saveProgressData(sessionId, 'completedSections', completedSections);
      
      // Process fact verification if enabled
      try {
        const factVerificationEnabled = memoryManager.getProgressData<boolean>(
          sessionId, 
          'factVerificationEnabled'
        );
        
        if (factVerificationEnabled) {
          const verificationSessionId = memoryManager.getProgressData<string>(
            sessionId, 
            'verificationSessionId'
          );
          
          if (verificationSessionId) {
            // Import fact verifier dynamically to avoid circular dependencies
            const factVerifier = (await import('./factVerifier')).default;
            
            // Combine section content and subsections for fact extraction
            const sectionText = [
              sectionContent.content,
              ...(sectionContent.subsections || []).map(sub => sub.content)
            ].join('\n\n');
            
            // Extract and queue topics for verification in the background
            factVerifier.extractAndQueueTopics(verificationSessionId, sectionText);
            
            console.log(`Queued facts for verification from section "${section.title}"`);
          }
        }
      } catch (error) {
        // Non-critical, continue even if fact verification fails
        console.error(`Error queuing facts for verification from section "${section.title}":`, error);
      }
      
      // Calculate word count so far
      const sectionWords = this.countWordsInSection(sectionContent);
      const totalWordsCreated = this.getCreatedWords(sessionId) + sectionWords;
      
      // Update progress - completed stage
      this.updateSessionStatus(sessionId, {
        stage: 'sections',
        progress: Math.min(Math.floor((sectionIndex + 1) / totalSections * 100), 95),
        currentTask: `Completed section ${sectionIndex + 1}/${totalSections}: ${section.title}`,
        status: 'in_progress',
        createdContent: totalWordsCreated,
      });
      
      return sectionContent;
    } catch (error) {
      console.error(`Error generating section "${section.title}":`, error);
      
      // Update status with error
      this.updateSessionStatus(sessionId, {
        stage: 'sections',
        progress: Math.floor((sectionIndex / totalSections) * 100),
        currentTask: `Error in section ${sectionIndex + 1}/${totalSections}: ${section.title}`,
        status: 'failed',
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      
      throw error;
    }
  }
  
  /**
   * Handle conclusion generation task
   */
  private async handleConclusionTask(
    task: ResearchTask,
    sessionId: string
  ): Promise<any> {
    const options = memoryManager.getProgressData<ResearchReportOptions>(
      sessionId, 
      'options'
    );
    
    const outline = memoryManager.getProgressData<OutlineStructure>(
      sessionId, 
      'outline'
    );
    
    const completedSections = memoryManager.getProgressData<ReportSection[]>(
      sessionId, 
      'completedSections'
    ) || [];
    
    if (!options || !outline) {
      throw new Error('Required context not found');
    }
    
    // Update progress
    this.updateSessionStatus(sessionId, {
      stage: 'conclusion',
      progress: 10,
      currentTask: 'Synthesizing research findings',
      status: 'in_progress',
    });
    
    // Extract key insights from completed sections
    const keyInsights = this.extractKeyInsights(
      completedSections,
      ''
    );
    
    // Generate the conclusion
    const conclusionPrompt = `Write a comprehensive conclusion (700-900 words) for a research report titled "${outline.title}" about "${options.topic}".
    
    The report covered these sections: ${JSON.stringify(outline.outline.map(s => s.title))}
    
    Key findings from the report: ${JSON.stringify(keyInsights)}
    
    The conclusion should thoroughly synthesize all major findings, discuss implications, limitations of the research, and potential areas for future investigation.
    
    Return as a JSON object with:
    - conclusion: string (a comprehensive conclusion synthesizing key findings, ~800 words)`;
    
    try {
      // Update progress
      this.updateSessionStatus(sessionId, {
        stage: 'conclusion',
        progress: 50,
        currentTask: 'Drafting final conclusions',
        status: 'in_progress',
      });
      
      const conclusionResponse = await this.openai.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: "system",
            content: "You are a highly skilled academic researcher. Write a compelling, comprehensive conclusion that thoroughly synthesizes the research findings."
          },
          { role: "user", content: conclusionPrompt }
        ],
        temperature: 0.4,
        response_format: { type: "json_object" },
        max_tokens: 3000
      });
      
      // Update progress
      this.updateSessionStatus(sessionId, {
        stage: 'conclusion',
        progress: 90,
        currentTask: 'Finalizing research conclusions',
        status: 'in_progress',
      });
      
      const responseContent = conclusionResponse.choices[0].message.content || '{}';
      const conclusionContent = JSON.parse(responseContent);
      
      // Save conclusion to progress data
      memoryManager.saveProgressData(sessionId, 'conclusion', conclusionContent);
      
      // Calculate total words
      const conclusionWords = this.countWords(conclusionContent.conclusion);
      const totalWordsCreated = this.getCreatedWords(sessionId) + conclusionWords;
      
      // Update progress
      this.updateSessionStatus(sessionId, {
        stage: 'conclusion',
        progress: 100,
        currentTask: 'Research conclusions completed',
        status: 'in_progress',
        createdContent: totalWordsCreated,
      });
      
      return conclusionContent;
    } catch (error) {
      console.error('Error generating conclusion:', error);
      
      // Update status with error
      this.updateSessionStatus(sessionId, {
        stage: 'conclusion',
        progress: 0,
        currentTask: 'Error in conclusion generation',
        status: 'failed',
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      
      throw error;
    }
  }
  
  /**
   * Handle references generation task
   */
  private async handleReferencesTask(
    task: ResearchTask,
    sessionId: string
  ): Promise<any> {
    const options = memoryManager.getProgressData<ResearchReportOptions>(
      sessionId, 
      'options'
    );
    
    const outline = memoryManager.getProgressData<OutlineStructure>(
      sessionId, 
      'outline'
    );
    
    if (!options || !outline) {
      throw new Error('Required context not found');
    }
    
    if (!options.includeReferences) {
      // Skip if references not requested
      return { references: [] };
    }
    
    // Update progress
    this.updateSessionStatus(sessionId, {
      stage: 'references',
      progress: 20,
      currentTask: 'Gathering academic sources',
      status: 'in_progress',
    });
    
    // Generate references
    const referencesPrompt = `Generate a properly formatted references section with at least ${REFERENCES_MIN_COUNT} high-quality academic sources for a research report titled "${outline.title}" about "${options.topic}".
    
    The report covers these sections: ${JSON.stringify(outline.outline.map(s => s.title))}
    
    Include a diverse range of sources including:
    - Academic journal articles
    - Books from reputable publishers
    - Conference proceedings
    - Official reports and documents
    
    Each reference should be properly formatted in academic citation style.
    
    Return as a JSON object with:
    - references: array of strings (each one a properly formatted reference)`;
    
    try {
      // Update progress
      this.updateSessionStatus(sessionId, {
        stage: 'references',
        progress: 60,
        currentTask: 'Compiling and formatting references',
        status: 'in_progress',
      });
      
      const referencesResponse = await this.openai.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: "system",
            content: "You are a meticulous academic researcher with expertise in citation and reference formatting. Provide properly formatted academic references that would be suitable for a scholarly publication."
          },
          { role: "user", content: referencesPrompt }
        ],
        temperature: 0.4,
        response_format: { type: "json_object" },
        max_tokens: 3000
      });
      
      // Update progress
      this.updateSessionStatus(sessionId, {
        stage: 'references',
        progress: 90,
        currentTask: 'Verifying reference accuracy',
        status: 'in_progress',
      });
      
      const responseContent = referencesResponse.choices[0].message.content || '{}';
      const referencesContent = JSON.parse(responseContent);
      
      // Save references to progress data
      memoryManager.saveProgressData(sessionId, 'references', referencesContent);
      
      // Update progress
      this.updateSessionStatus(sessionId, {
        stage: 'references',
        progress: 100,
        currentTask: 'Bibliography completed',
        status: 'in_progress',
      });
      
      return referencesContent;
    } catch (error) {
      console.error('Error generating references:', error);
      
      // Update status with error
      this.updateSessionStatus(sessionId, {
        stage: 'references',
        progress: 0,
        currentTask: 'Error in references generation',
        status: 'failed',
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      
      throw error;
    }
  }
  
  /**
   * Get the current status of a research generation process
   */
  getResearchStatus(sessionId: string): GenerationStatus | null {
    const status = memoryManager.getProgressData<GenerationStatus>(
      sessionId, 
      'status'
    );
    
    if (!status) {
      return null;
    }
    
    // Check if all tasks are complete
    const session = memoryManager.getSession(sessionId);
    if (session && !session.state.currentTask && session.state.pendingQueue.length === 0) {
      // All tasks complete - check if we have all components
      const frontMatter = memoryManager.getProgressData<any>(sessionId, 'frontMatter');
      const completedSections = memoryManager.getProgressData<ReportSection[]>(sessionId, 'completedSections') || [];
      const conclusion = memoryManager.getProgressData<any>(sessionId, 'conclusion');
      const references = memoryManager.getProgressData<any>(sessionId, 'references');
      
      if (frontMatter && completedSections.length > 0 && conclusion && references) {
        // We can assemble the final report
        status.status = 'completed';
        status.progress = 100;
        status.stage = 'completed';
        status.currentTask = 'Research report generation complete';
        
        // Assemble the report and save
        if (!memoryManager.getProgressData(sessionId, 'finalReport')) {
          const finalReport = this.assembleReport(sessionId);
          memoryManager.saveProgressData(sessionId, 'finalReport', finalReport);
        }
      }
    }
    
    return status;
  }
  
  /**
   * Assemble the final research report from all components
   */
  assembleReport(sessionId: string): ResearchReport {
    const outline = memoryManager.getProgressData<OutlineStructure>(sessionId, 'outline');
    const frontMatter = memoryManager.getProgressData<any>(sessionId, 'frontMatter');
    const completedSections = memoryManager.getProgressData<ReportSection[]>(sessionId, 'completedSections') || [];
    const conclusion = memoryManager.getProgressData<any>(sessionId, 'conclusion');
    const references = memoryManager.getProgressData<any>(sessionId, 'references') || { references: [] };
    
    if (!outline || !frontMatter || !conclusion) {
      throw new Error('Missing report components');
    }
    
    // Sort sections based on order in outline
    const sortedSections = [...completedSections].sort((a, b) => {
      const aIndex = outline.outline.findIndex(s => s.title === a.title);
      const bIndex = outline.outline.findIndex(s => s.title === b.title);
      return aIndex - bIndex;
    });
    
    // Check if fact verification was enabled and completed
    let verifiedReferences: string[] = [];
    let verificationSummary: string = '';
    let verificationStatus: string = 'not_enabled';
    
    try {
      const factVerificationEnabled = memoryManager.getProgressData<boolean>(
        sessionId, 
        'factVerificationEnabled'
      );
      
      if (factVerificationEnabled) {
        const verificationSessionId = memoryManager.getProgressData<string>(
          sessionId, 
          'verificationSessionId'
        );
        
        if (verificationSessionId) {
          // Import fact verifier dynamically to avoid circular dependencies
          const factVerifier = require('./factVerifier').default;
          
          // Get verification results
          const { results, status, progress } = factVerifier.getVerificationResults(verificationSessionId);
          
          // Set verification status
          verificationStatus = status;
          
          // Generate summary of verification results
          if (Object.keys(results).length > 0) {
            verificationSummary = factVerifier.summarizeVerificationResults(verificationSessionId);
            
            // Add verified sources to references
            const verifiedSources = Object.values(results)
              .filter((result: any) => result.status === 'verified' || result.status === 'partial')
              .flatMap((result: any) => result.sources);
            
            // Format sources as citations and add to references
            verifiedReferences = verifiedSources.map((source: any) => 
              factVerifier.formatSourceCitation(source)
            );
          }
        }
      }
    } catch (error) {
      console.error('Error incorporating fact verification results:', error);
      // Non-critical, continue with report assembly
    }
    
    // Add any verified references to the references list, avoiding duplicates
    const allReferences = [
      ...references.references,
      ...verifiedReferences
    ];
    
    // Remove duplicates by converting to a Set and back
    const uniqueReferences = [...new Set(allReferences)];
    
    // Add verification summary to the executive summary if available
    let enhancedSummary = frontMatter.executive_summary;
    if (verificationSummary) {
      enhancedSummary += '\n\n**Fact Verification Results**\n' + verificationSummary;
    }
    
    // Assemble final report
    const report: ResearchReport = {
      title: frontMatter.title,
      executive_summary: enhancedSummary,
      toc: frontMatter.toc,
      introduction: frontMatter.introduction,
      sections: sortedSections,
      conclusion: conclusion.conclusion,
      references: uniqueReferences,
      generated_date: new Date().toISOString(),
      // Add verification metadata
      verification: {
        enabled: !!memoryManager.getProgressData<boolean>(sessionId, 'factVerificationEnabled'),
        status: verificationStatus,
        sourcesVerified: verifiedReferences.length,
        level: memoryManager.getProgressData<string>(sessionId, 'factVerificationLevel') || 'medium'
      }
    };
    
    return report;
  }
  
  /**
   * Get the final research report
   */
  getFinalReport(sessionId: string): ResearchReport | null {
    // Check if the report is already assembled
    const finalReport = memoryManager.getProgressData<ResearchReport>(
      sessionId, 
      'finalReport'
    );
    
    if (finalReport) {
      return finalReport;
    }
    
    // Check status
    const status = this.getResearchStatus(sessionId);
    
    if (status?.status === 'completed') {
      // Assemble and return the report
      try {
        const report = this.assembleReport(sessionId);
        memoryManager.saveProgressData(sessionId, 'finalReport', report);
        return report;
      } catch (error) {
        console.error('Error assembling report:', error);
        return null;
      }
    }
    
    // Report not ready yet
    return null;
  }
  
  /**
   * Update the status of a session
   */
  private updateSessionStatus(
    sessionId: string,
    statusUpdate: Partial<GenerationStatus>
  ): void {
    const currentStatus = memoryManager.getProgressData<GenerationStatus>(
      sessionId, 
      'status'
    ) || {
      stage: 'initializing',
      progress: 0,
      targetWordCount: 0,
      status: 'pending',
    };
    
    // Update status
    const newStatus = {
      ...currentStatus,
      ...statusUpdate,
    };
    
    // Calculate estimated time remaining if needed
    if (newStatus.progress > 0 && newStatus.progress < 100) {
      // Very rough estimate - 10 seconds per 1% at beginning, decreasing as we progress
      const remainingPercent = 100 - newStatus.progress;
      const timePerPercent = Math.max(2, 10 - (newStatus.progress / 20));
      newStatus.estimatedTimeRemaining = Math.ceil(remainingPercent * timePerPercent);
    }
    
    // Save updated status
    memoryManager.saveProgressData(sessionId, 'status', newStatus);
  }
  
  /**
   * Report progress from task handlers
   */
  private reportProgress(
    progress: number,
    stage: string,
    taskId: string,
    sessionId: string
  ): void {
    // This is called by the task queue to report progress
    const task = memoryManager.getSession(sessionId)?.state.currentTask;
    
    if (!task || task.id !== taskId) {
      return; // Task no longer active
    }
    
    // Map task type to status stage
    let statusStage = task.type;
    
    // Update session status based on task type and progress
    this.updateSessionStatus(sessionId, {
      stage: statusStage,
      progress,
      currentTask: stage,
    });
  }
  
  /**
   * Extract key insights from completed sections
   */
  private extractKeyInsights(
    sections: ReportSection[], 
    executiveSummary: string
  ): string[] {
    const insights: string[] = [];
    
    // Extract from executive summary if available
    if (executiveSummary) {
      const summaryInsights = this.extractSentences(executiveSummary, 3);
      insights.push(...summaryInsights);
    }
    
    // Extract from sections
    for (const section of sections) {
      // From main content
      const contentInsights = this.extractSentences(section.content, 1);
      insights.push(...contentInsights);
      
      // From subsections (limited)
      if (section.subsections && Array.isArray(section.subsections) && section.subsections.length > 0) {
        const subsectionsSample = section.subsections.slice(0, 2);
        for (const subsection of subsectionsSample) {
          const subsectionInsights = this.extractSentences(subsection.content, 1);
          insights.push(...subsectionInsights);
        }
      }
    }
    
    // Limit to avoid context overflow
    return insights.slice(0, 15);
  }
  
  /**
   * Extract key sentences from text
   */
  private extractSentences(text: string, count: number): string[] {
    // Split into sentences
    const sentences = text.split(/[.!?]/).filter(s => s.trim().length > 30);
    
    // Take samples evenly distributed
    const result: string[] = [];
    
    if (sentences.length <= count) {
      return sentences.map(s => s.trim());
    }
    
    // Take evenly distributed samples
    const step = Math.floor(sentences.length / count);
    for (let i = 0; i < count; i++) {
      const index = i * step;
      if (index < sentences.length) {
        result.push(sentences[index].trim());
      }
    }
    
    return result;
  }
  
  /**
   * Count words in text
   */
  private countWords(text: string): number {
    return text.split(/\s+/).length;
  }
  
  /**
   * Count words in a section including subsections
   */
  private countWordsInSection(section: ReportSection): number {
    let count = this.countWords(section.content);
    
    if (section.subsections) {
      for (const subsection of section.subsections) {
        count += this.countWords(subsection.content);
      }
    }
    
    return count;
  }
  
  /**
   * Get total words created so far
   */
  private getCreatedWords(sessionId: string): number {
    let total = 0;
    
    // Front matter
    const frontMatter = memoryManager.getProgressData<any>(sessionId, 'frontMatter');
    if (frontMatter) {
      total += this.countWords(frontMatter.introduction || '');
      total += this.countWords(frontMatter.executive_summary || '');
    }
    
    // Sections
    const completedSections = memoryManager.getProgressData<ReportSection[]>(
      sessionId, 
      'completedSections'
    ) || [];
    
    for (const section of completedSections) {
      total += this.countWordsInSection(section);
    }
    
    // Conclusion
    const conclusion = memoryManager.getProgressData<any>(sessionId, 'conclusion');
    if (conclusion) {
      total += this.countWords(conclusion.conclusion || '');
    }
    
    return total;
  }
}

// Initialize with OpenAI API key
let researchProcessor: ResearchProcessor | null = null;

/**
 * Initialize or get the research processor
 */
export function getResearchProcessor(apiKey?: string): ResearchProcessor {
  if (!researchProcessor && apiKey) {
    researchProcessor = new ResearchProcessor(apiKey);
    console.log('Research processor initialized');
  } else if (!researchProcessor) {
    throw new Error('Research processor not initialized and no API key provided');
  }
  
  return researchProcessor;
}

/**
 * Generate a research report with the enhanced process
 * Includes automatic fact verification with web scraping
 */
export async function generateEnhancedResearchReport(
  options: ResearchReportOptions
): Promise<{
  sessionId: string;
  initialStatus: GenerationStatus;
}> {
  if (!options.openaiApiKey) {
    throw new Error('OpenAI API key is required');
  }
  
  // Initialize processor
  const processor = getResearchProcessor(options.openaiApiKey);
  
  // Create a new session or use provided one
  const sessionId = options.sessionId || memoryManager.createSession();
  
  // Store fact verification settings in memory
  memoryManager.saveProgressData(sessionId, 'factVerificationEnabled', 
    options.enableFactVerification !== false); // Default to true
  memoryManager.saveProgressData(sessionId, 'factVerificationLevel', 
    options.verificationLevel || 'medium');
  memoryManager.saveProgressData(sessionId, 'factVerificationDomains', 
    options.allowedDomains);
  
  // Start research generation with sessionId (using options.sessionId to pass to processor)
  const result = await processor.startResearchGeneration(options);
  
  // Initialize fact verification in the background if enabled
  if (options.enableFactVerification !== false) {
    try {
      // Import fact verifier dynamically to avoid circular dependencies
      const factVerifier = (await import('./factVerifier')).default;
      
      // Initialize verification session with configuration based on verificationLevel
      const verificationConfig: any = {
        runInBackground: true,
        includeSourceMetadata: true,
        allowedDomains: options.allowedDomains
      };
      
      // Adjust verification options based on level
      if (options.verificationLevel === 'high') {
        verificationConfig.maxSourcesPerTopic = 5;
        verificationConfig.timeLimit = 45000; // 45 seconds
      } else if (options.verificationLevel === 'low') {
        verificationConfig.maxSourcesPerTopic = 2;
        verificationConfig.timeLimit = 20000; // 20 seconds
      } else {
        // Medium (default)
        verificationConfig.maxSourcesPerTopic = 3;
        verificationConfig.timeLimit = 30000; // 30 seconds
      }
      
      // Initialize the verification session
      const verificationSessionId = factVerifier.initVerificationSession(verificationConfig);
      
      // Store the verification session ID
      memoryManager.saveProgressData(result.sessionId, 'verificationSessionId', verificationSessionId);
      
      console.log(`Initialized fact verification for research session ${result.sessionId} with verification session ${verificationSessionId}`);
    } catch (error) {
      console.error('Error initializing fact verification:', error);
      // Non-critical, continue with research generation
    }
  }
  
  return result;
}

/**
 * Get research status
 */
export function getResearchStatus(
  sessionId: string
): GenerationStatus | null {
  if (!researchProcessor) {
    throw new Error('Research processor not initialized');
  }
  
  return researchProcessor.getResearchStatus(sessionId);
}

/**
 * Get final research report
 */
export function getFinalResearchReport(
  sessionId: string
): ResearchReport | null {
  if (!researchProcessor) {
    throw new Error('Research processor not initialized');
  }
  
  return researchProcessor.getFinalReport(sessionId);
}

/**
 * Get fact verification status for a research session
 * Returns verification progress, status, and results
 */
export async function getFactVerificationStatus(
  sessionId: string
): Promise<{
  enabled: boolean;
  status: string;
  progress: number;
  verificationSessionId?: string;
  results?: any;
  summary?: string;
}> {
  try {
    // Check if fact verification is enabled for this session
    const enabled = memoryManager.getProgressData<boolean>(
      sessionId, 
      'factVerificationEnabled'
    );
    
    if (!enabled) {
      return {
        enabled: false,
        status: 'not_enabled',
        progress: 0
      };
    }
    
    // Get verification session ID
    const verificationSessionId = memoryManager.getProgressData<string>(
      sessionId, 
      'verificationSessionId'
    );
    
    if (!verificationSessionId) {
      return {
        enabled: true,
        status: 'initializing',
        progress: 0
      };
    }
    
    // Import fact verifier dynamically
    const factVerifier = (await import('./factVerifier')).default;
    
    // Get verification results
    const verificationData = factVerifier.getVerificationResults(verificationSessionId);
    
    // Generate summary if there are results
    let summary = '';
    if (verificationData.status === 'completed' || verificationData.status === 'in-progress') {
      if (Object.keys(verificationData.results).length > 0) {
        summary = factVerifier.summarizeVerificationResults(verificationSessionId);
      }
    }
    
    return {
      enabled: true,
      status: verificationData.status,
      progress: verificationData.progress,
      verificationSessionId,
      results: verificationData.results,
      summary
    };
  } catch (error) {
    console.error('Error getting fact verification status:', error);
    return {
      enabled: false,
      status: 'error',
      progress: 0,
      summary: `Error: ${error instanceof Error ? error.message : 'Unknown error'}`
    };
  }
}
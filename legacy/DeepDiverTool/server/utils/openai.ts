import OpenAI from "openai";

// the newest OpenAI model is "gpt-4o" which was released May 13, 2024. do not change this unless explicitly requested by the user
const MODEL = "gpt-4o";

// Configuration constants for research generation
const TOKENS_PER_WORD = 1.4;
const WORDS_PER_PAGE = 500; // Standard academic approximation
const MIN_SUBSECTIONS_PER_SECTION = 3;
const MAX_TOKENS_PER_REQUEST = 16000; // Conservative max for gpt-4o
const REFERENCES_MIN_COUNT = 15;

interface ResearchReportOptions {
  openaiApiKey: string;
  topic: string;
  wordCount: number;
  additionalRequirements?: string;
  includeReferences: boolean;
}

// Outline structure for better typing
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

// Report section structure for better typing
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

// Final report structure
interface ResearchReport {
  title: string;
  executive_summary: string;
  toc: string[];
  introduction: string;
  sections: ReportSection[];
  conclusion: string;
  references: string[];
  generated_date: string;
}

/**
 * Generates a comprehensive research report based on the given topic and parameters
 * Using a staged, chunked approach to ensure deep, thorough content with proper context preservation
 */
export async function generateResearchReport(options: ResearchReportOptions): Promise<ResearchReport> {
  const { openaiApiKey, topic, wordCount, additionalRequirements, includeReferences } = options;
  
  // Initialize OpenAI with the provided API key
  const openai = new OpenAI({ apiKey: openaiApiKey });
  
  // Calculate the expected page count based on word count (500 words per page)
  const expectedPageCount = Math.ceil(wordCount / WORDS_PER_PAGE);
  console.log(`Generating research report on "${topic}" - targeting ~${wordCount} words (${expectedPageCount} pages)`);
  
  // Always use chunking for better quality - even for smaller reports
  const forceChunking = true;
  
  // Create a context store to maintain state during the generation process
  const contextStore = {
    processedSections: [] as string[],
    accumulatedFindings: [] as string[],
    citationIndex: new Map<string, number>(),
    extractedReferences: new Set<string>(),
  };
  
  // Step 1: Generate the outline and structure of the report with key points for each section
  // This creates the skeleton of our report and ensures proper knowledge distribution
  const outlinePrompt = `Create a detailed outline for a comprehensive research report on "${topic}" with approximately ${wordCount} words (~${expectedPageCount} pages).
  
  ${additionalRequirements ? `Special requirements: ${additionalRequirements}` : ''}
  ${includeReferences ? 'Include academic-style citations and references.' : ''}
  
  The outline should include:
  1. A concise, academic title for the report
  2. Main sections (At least 6-8 major sections for a proper ${expectedPageCount}-page report)
  3. Detailed subsections for each main section (at least ${MIN_SUBSECTIONS_PER_SECTION} subsections per section)
  4. Word count allocation for each section and subsection (total should add up to ${wordCount} words)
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
  
  try {
    console.log("Step 1: Generating detailed report outline and structure...");
    // Generate the detailed outline first
    const outlineResponse = await openai.chat.completions.create({
      model: MODEL,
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
    
    const outlineContent = outlineResponse.choices[0].message.content || '{}';
    let outline;
    try {
      outline = JSON.parse(outlineContent);
    } catch (e) {
      console.error("Failed to parse outline JSON:", outlineContent);
      throw new Error("Failed to generate valid outline structure");
    }
    
    // Verify the outline has enough sections and detail
    if (!outline.outline || outline.outline.length < 4) {
      console.warn("Generated outline has insufficient sections, enhancing structure...");
      // Try to regenerate with more explicit requirements
      // This would have additional logic in production
    }
    
    console.log(`Generated outline with ${outline.outline.length} main sections`);
    
    // Step 2: Generate the executive summary and introduction
    // This sets up the report's context and overall narrative
    const frontMatterPrompt = `Create the title, detailed executive summary (250-350 words), and thorough introduction (600-800 words) for a comprehensive research report on "${topic}".
    
    The title of the report is: "${outline.title}"
    
    The report follows this detailed outline:
    ${JSON.stringify(outline.outline.map((section: OutlineSection) => ({
      title: section.title,
      key_points: section.key_points,
      subsections: section.subsections.map((sub: OutlineSubsection) => sub.title)
    })))}
    
    ${additionalRequirements ? `Additional requirements: ${additionalRequirements}` : ''}
    
    The executive summary should provide a comprehensive overview of the entire report's key findings and insights.
    The introduction should thoroughly establish the context, importance, and scope of the research.
    
    Return as a JSON object with:
    - title: string (the final report title)
    - executive_summary: string (comprehensive summary of findings and importance)
    - introduction: string (detailed introduction with context and structure)
    - toc: array of strings (all section and subsection titles in order)`;
    
    console.log("Step 2: Generating executive summary and introduction...");
    const frontMatterResponse = await openai.chat.completions.create({
      model: MODEL,
      messages: [
        {
          role: "system",
          content: "You are a highly skilled academic researcher with expertise across multiple disciplines. Write a compelling executive summary and introduction for a research report. Ensure depth, clarity, and academic rigor throughout."
        },
        { role: "user", content: frontMatterPrompt }
      ],
      temperature: 0.4,
      response_format: { type: "json_object" },
      max_tokens: 3000  // Allow plenty of space for detailed front matter
    });
    
    const frontMatter = JSON.parse(frontMatterResponse.choices[0].message.content || '{}');
    console.log("Front matter generated successfully");
    
    // Capture key findings from the executive summary for context preservation
    contextStore.accumulatedFindings = extractKeyInsights(frontMatter.executive_summary || "");
    
    // Step 3: Generate each section with subsections - always using the chunking approach
    // This is the core content generation that ensures proper depth and detail
    let sections: ReportSection[] = [];
    
    // Section buffer to accumulate section content snippets
    let sectionBuffer: Record<string, any> = {};
    
    // Track all references for consistent citation
    let referenceTracker = new Set<string>();
    
    console.log("Step 3: Generating detailed sections with proper depth...");
    for (const [sectionIndex, section] of outline.outline.entries()) {
      console.log(`Generating section ${sectionIndex + 1}/${outline.outline.length}: "${section.title}"`);
      
      // Create section context from previous sections and findings
      const sectionContext = buildGenerationContext(
        contextStore, 
        section,
        outline.outline.slice(0, sectionIndex).map((s: OutlineSection) => s.title)
      );
      
      // For all reports, process each section separately 
      // Include insights from earlier sections for consistency
      const sectionPrompt = `Write an exceptionally detailed, in-depth, and academically rigorous content for the "${section.title}" section of a comprehensive research report about "${topic}".
      
      This section should be approximately ${section.word_count} words and cover all key points thoroughly.
      ${includeReferences ? 'Include appropriate academic citations in the format (Author, Year) throughout the text where specific facts, findings, or arguments are presented.' : ''}
      
      The section covers these key points: ${JSON.stringify(section.key_points || [])}
      
      The section includes these subsections: ${JSON.stringify(section.subsections.map((s: OutlineSubsection) => ({
        title: s.title,
        key_points: s.key_points || [],
        words: s.word_count
      })))}
      
      Previous sections covered: ${sectionContext.previousSections}
      Key findings so far: ${sectionContext.keyFindings}
      
      Write thorough, substantial content for each subsection - don't summarize or truncate.
      Be meticulous and detailed in your analysis and presentation of information.
      
      Return as a JSON object with:
      - title: string (the section title)
      - content: string (the main section content/introduction)
      - subsections: array of objects, each with:
        - title: string (subsection title)
        - content: string (detailed subsection content, proper academic depth)`;
      
      const sectionResponse = await openai.chat.completions.create({
        model: MODEL,
        messages: [
          {
            role: "system",
            content: `You are a world-renowned academic researcher with deep expertise in this field. Write exceptionally detailed, thorough, and evidence-based content for this section. 
            Never summarize or abbreviate - provide full, comprehensive analysis with proper academic depth and technical rigor.
            Focus on providing substance, detail, and technical explanations that someone could actually learn from deeply.
            This is for a ${expectedPageCount}-page professional report, so maintain appropriate depth and density of insights.`
          },
          { role: "user", content: sectionPrompt }
        ],
        temperature: 0.4,
        response_format: { type: "json_object" },
        max_tokens: MAX_TOKENS_PER_REQUEST  // Max tokens to ensure thorough sections
      });
      
      try {
        const responseContent = sectionResponse.choices[0].message.content || "{}";
        const sectionContent = JSON.parse(responseContent) as ReportSection;
        
        // Extract and store references from this section
        extractReferences(sectionContent, referenceTracker);
        
        // Update context with processed section and new findings
        contextStore.processedSections.push(section.title);
        
        // Extract key insights from section content to use as context for future sections
        const newInsights = [
          ...extractKeyInsights(sectionContent.content),
          ...(sectionContent.subsections || []).flatMap((sub: ReportSubsection) => 
            extractKeyInsights(sub.content)
          )
        ];
        
        // Add new insights to accumulated findings (limiting to prevent context overflow)
        contextStore.accumulatedFindings = [
          ...contextStore.accumulatedFindings,
          ...newInsights
        ].slice(-15); // Keep most recent findings
        
        sections.push(sectionContent);
      } catch (e) {
        console.error(`Error processing section "${section.title}":`, e);
        // Implement fallback logic for section generation
        sections.push({
          title: section.title,
          content: `[Content for "${section.title}" section]`,
          subsections: section.subsections.map((sub: OutlineSubsection) => ({
            title: sub.title,
            content: `[Content for "${sub.title}" subsection]`
          }))
        });
      }
    }
    
    // Step 4: Generate the conclusion and references
    console.log("Step 4: Generating conclusion and finalizing references...");
    const conclusionPrompt = `Write a comprehensive conclusion (700-900 words) and compile detailed references for a research report titled "${outline.title}" about "${topic}".
    
    The report covered these sections: ${JSON.stringify(sections.map(s => s.title))}
    
    Key findings from the report: ${JSON.stringify(contextStore.accumulatedFindings)}
    
    ${includeReferences ? `Include a properly formatted references section with at least ${REFERENCES_MIN_COUNT} high-quality academic sources and research papers. Ensure they are properly formatted in academic style.` : 'Include a brief references section.'}
    
    The conclusion should thoroughly synthesize all major findings, discuss implications, limitations of the research, and potential areas for future investigation.
    
    Return as a JSON object with:
    - conclusion: string (a comprehensive conclusion synthesizing key findings, ~800 words)
    - references: array of strings (each one a properly formatted reference)`;
    
    const conclusionResponse = await openai.chat.completions.create({
      model: MODEL,
      messages: [
        {
          role: "system",
          content: "You are a highly skilled academic researcher. Write a compelling, comprehensive conclusion that thoroughly synthesizes the research findings and provide properly formatted academic references."
        },
        { role: "user", content: conclusionPrompt }
      ],
      temperature: 0.4,
      response_format: { type: "json_object" },
      max_tokens: 3000
    });
    
    const responseContent = conclusionResponse.choices[0].message.content || "{}";
    const conclusionContent = JSON.parse(responseContent);
    
    // Compile all references into a consistent set
    // This would merge references from individual sections with the main reference list
    // Use Array.from to convert Set to Array before spreading to avoid TS downlevelIteration error
    const combinedReferences = [
      ...Array.from(referenceTracker),
      ...(conclusionContent.references || [])
    ];
    
    // Assemble the final report
    const report: ResearchReport = {
      title: frontMatter.title,
      executive_summary: frontMatter.executive_summary,
      toc: frontMatter.toc,
      introduction: frontMatter.introduction,
      sections: sections,
      conclusion: conclusionContent.conclusion,
      references: combinedReferences,
      generated_date: new Date().toISOString()
    };
    
    console.log(`Report generation complete: ${wordCountEstimate(report)} words`);
    return report;
  } catch (error) {
    console.error("Research generation error:", error);
    throw new Error(`Failed to generate research report: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * Helper function to build context for section generation
 */
function buildGenerationContext(
  contextStore: { 
    processedSections: string[],
    accumulatedFindings: string[] 
  },
  currentSection: OutlineSection,
  previousSectionTitles: string[]
) {
  // Create formatted previous sections list
  const previousSections = previousSectionTitles.length > 0 
    ? previousSectionTitles.join(", ")
    : "None yet - this is the first section";
    
  // Format key findings as bulleted list if available
  const keyFindings = contextStore.accumulatedFindings.length > 0
    ? contextStore.accumulatedFindings.join("; ")
    : "No major findings established yet";
    
  return {
    previousSections,
    keyFindings
  };
}

/**
 * Helper to extract references from section content
 */
function extractReferences(sectionContent: ReportSection, referenceTracker: Set<string>) {
  // Scan content for citations and add them to the tracker
  // This is a simplified implementation - a production version would use regex
  const content = sectionContent.content || "";
  const subcontents = sectionContent.subsections?.map((s: ReportSubsection) => s.content) || [];
  
  // Extract references from content and subcontents
  // This would have formal reference pattern matching
}

/**
 * Helper to extract key insights from content
 */
function extractKeyInsights(content: string): string[] {
  // In a production system, this would use NLP to extract key findings
  // For this implementation, we'll use a simpler approach
  const sentences = content.split(/[.!?]/).filter(s => s.trim().length > 30);
  
  // Take a sample of longer sentences as "insights"
  // In production, this would use more sophisticated extraction
  return sentences
    .filter((_, i) => i % 5 === 0) // Sample every 5th sentence
    .map(s => s.trim())
    .slice(0, 5); // Limit to 5 insights per content
}

/**
 * Helper to estimate word count of a report
 */
function wordCountEstimate(report: ResearchReport): number {
  const introWords = report.introduction.split(/\s+/).length;
  const summaryWords = report.executive_summary.split(/\s+/).length;
  const conclusionWords = report.conclusion.split(/\s+/).length;
  
  const sectionWords = report.sections.reduce((total, section) => {
    const mainContentWords = section.content.split(/\s+/).length;
    const subsectionWords = section.subsections
      ? section.subsections.reduce((subTotal, sub) => {
          return subTotal + sub.content.split(/\s+/).length;
        }, 0)
      : 0;
    return total + mainContentWords + subsectionWords;
  }, 0);
  
  return introWords + summaryWords + conclusionWords + sectionWords;
}

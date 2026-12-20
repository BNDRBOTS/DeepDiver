import type { Express, Request, Response } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { reportRequestSchema } from "@shared/schema";
import { 
  initScraperSessionSchema,
  scrapeRequestSchema,
  transformRequestSchema,
  pseudocodeRequestSchema,
  renderRequestSchema
} from "@shared/scraperSchema";
import { generateResearchReport } from "./utils/openai";
import rateLimit from "express-rate-limit";
import cookieParser from "cookie-parser";
import { ZodError } from "zod";
import { fromZodError } from "zod-validation-error";
import Stripe from "stripe";
import scraper from "./utils/scraper";
import { memoryManager } from "./utils/memoryManager";

// Make sure we have a Stripe secret key
if (!process.env.STRIPE_SECRET_KEY) {
  throw new Error("STRIPE_SECRET_KEY is required but was not found in environment variables");
}

// Initialize Stripe
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

// Price for research report access (in cents)
const PRODUCT_PRICE = 1999; // $19.99

// Rate limit for the API
const apiLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 5, // 5 requests per minute
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests, please try again later." },
  skip: (req, res) => process.env.NODE_ENV !== 'production' // Skip rate limiting in development
});

// Purchase validation middleware
const requirePurchase = async (req: Request, res: Response, next: Function) => {
  // First, check for demo user cookie explicitly
  if (req.cookies?.user_id === 'demo_user_1') {
    console.log("Demo user detected, bypassing payment check");
    return next();
  }
  
  // Check if we have a regular user session with paid status
  if (req.cookies?.user_id) {
    try {
      const userId = parseInt(req.cookies.user_id);
      if (!isNaN(userId)) {
        const user = await storage.getUser(userId);
        if (user && user.hasPaid) {
          return next();
        }
      }
    } catch (error) {
      console.error("Error validating user purchase:", error);
    }
  }
  
  // Log the reason for rejection
  console.log(`Payment required, user_id cookie: ${req.cookies?.user_id || 'not set'}`);
  return res.status(402).json({ error: "Payment required to access this endpoint" });
};

export async function registerRoutes(app: Express): Promise<Server> {
  // Use cookie parser for authentication
  app.use(cookieParser());
  
  // API configuration status endpoint
  app.get("/api/keys/status", async (req: Request, res: Response) => {
    try {
      // Check if we have the OpenAI API key set in environment
      const openaiConfigured = !!process.env.OPENAI_API_KEY;
      const stripeConfigured = !!process.env.STRIPE_SECRET_KEY;
      
      return res.json({ 
        configured: openaiConfigured && stripeConfigured 
      });
    } catch (error) {
      console.error("Error checking API keys:", error);
      return res.status(500).json({ error: "Failed to check API configuration status" });
    }
  });
  
  // Check purchase status
  app.get("/api/purchase-status", async (req: Request, res: Response) => {
    let purchased = false;
    
    // Check for demo user cookie
    if (req.cookies?.user_id === 'demo_user_1') {
      // Demo user is considered to have paid
      purchased = true;
      return res.json({ purchased });
    }
    
    // Normal production logic for real users
    if (req.cookies?.user_id) {
      try {
        const userId = parseInt(req.cookies.user_id);
        if (!isNaN(userId)) {
          const user = await storage.getUser(userId);
          if (user && user.hasPaid) {
            purchased = true;
          }
        }
      } catch (error) {
        console.error("Error checking purchase status:", error);
      }
    }
    
    return res.json({ purchased });
  });

  // Create checkout session (handles both Stripe and Gumroad)
  app.post("/api/create-checkout-session", async (req: Request, res: Response) => {
    try {
      const { email, processor = "stripe" } = req.body;
      
      if (!email) {
        return res.status(400).json({ error: "Email is required" });
      }
      
      // Find or create user by email
      let user = await storage.getUserByEmail(email);
      
      if (!user) {
        user = await storage.createUser({
          email,
          hasPaid: false,
          stripeCustomerId: null,
        });
      }
      
      // Set user cookie for 30 days
      res.cookie("user_id", user.id.toString(), {
        maxAge: 30 * 24 * 60 * 60 * 1000,
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "strict"
      });
      
      // Different checkout flow based on processor
      if (processor === "stripe") {
        // Create a Stripe checkout session
        const session = await stripe.checkout.sessions.create({
          payment_method_types: ["card"],
          line_items: [
            {
              price_data: {
                currency: "usd",
                product_data: {
                  name: "Deep Research Report Access",
                  description: "Access to generate AI-powered comprehensive research reports",
                },
                unit_amount: PRODUCT_PRICE,
              },
              quantity: 1,
            },
          ],
          mode: "payment",
          success_url: `${req.protocol}://${req.get("host")}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${req.protocol}://${req.get("host")}/checkout/cancel`,
          customer_email: email,
        });
        
        // Save the payment information
        await storage.savePayment({
          userId: user.id,
          email,
          stripeSessionId: session.id,
          amount: PRODUCT_PRICE,
          currency: "usd",
          status: "pending",
          stripePaymentIntentId: session.payment_intent?.toString(),
        });
        
        return res.json({ url: session.url });
      } else if (processor === "gumroad") {
        // Here would be the Gumroad integration
        // For now, we'll just use a placeholder URL
        
        // Generate a unique session ID for Gumroad
        const sessionId = `gumroad_${Date.now()}_${Math.random().toString(36).substring(2, 15)}`;
        
        // Save the payment information with Gumroad session
        await storage.savePayment({
          userId: user.id,
          email,
          stripeSessionId: sessionId, // Reusing the same field for now
          amount: PRODUCT_PRICE,
          currency: "usd",
          status: "pending",
          stripePaymentIntentId: null,
        });
        
        // In a real implementation, we would redirect to Gumroad
        // For placeholder, we'll just create a callback URL
        const gumroadCallbackUrl = `${req.protocol}://${req.get("host")}/checkout/success?session_id=${sessionId}`;
        
        return res.json({ 
          url: gumroadCallbackUrl, 
          note: "This is a placeholder for Gumroad integration"
        });
      } else {
        return res.status(400).json({ error: "Invalid payment processor" });
      }
    } catch (error) {
      console.error("Checkout error:", error);
      return res.status(500).json({ error: "Failed to create checkout session" });
    }
  });
  
  // Gumroad-specific checkout endpoint
  app.post("/api/create-gumroad-checkout", async (req: Request, res: Response) => {
    try {
      const { email } = req.body;
      
      if (!email) {
        return res.status(400).json({ error: "Email is required" });
      }
      
      // Find or create user by email
      let user = await storage.getUserByEmail(email);
      
      if (!user) {
        user = await storage.createUser({
          email,
          hasPaid: false,
          stripeCustomerId: null,
        });
      }
      
      // Set user cookie for 30 days
      res.cookie("user_id", user.id.toString(), {
        maxAge: 30 * 24 * 60 * 60 * 1000,
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "strict"
      });
      
      // Generate a unique session ID for Gumroad
      const sessionId = `gumroad_${Date.now()}_${Math.random().toString(36).substring(2, 15)}`;
      
      // Save the payment information with Gumroad session
      await storage.savePayment({
        userId: user.id,
        email,
        stripeSessionId: sessionId, // Reusing the same field for now
        amount: PRODUCT_PRICE,
        currency: "usd",
        status: "pending",
        stripePaymentIntentId: null,
      });
      
      // In a real implementation, we would:
      // 1. Create a Gumroad product or use an existing one
      // 2. Generate a purchase link with the proper parameters
      // 3. Redirect the user to that link
      
      // For placeholder, we'll just create a callback URL
      const gumroadCallbackUrl = `${req.protocol}://${req.get("host")}/checkout/success?session_id=${sessionId}`;
      
      return res.json({ 
        url: gumroadCallbackUrl, 
        note: "This is a placeholder for Gumroad integration"
      });
    } catch (error) {
      console.error("Gumroad checkout error:", error);
      return res.status(500).json({ error: "Failed to create Gumroad checkout" });
    }
  });

  // Checkout success handler
  app.get("/api/checkout/success", async (req: Request, res: Response) => {
    const { session_id } = req.query;
    
    if (typeof session_id !== "string") {
      return res.status(400).json({ error: "Invalid session ID" });
    }
    
    try {
      // Check if this is a Gumroad session ID
      if (session_id.startsWith('gumroad_')) {
        // For Gumroad, we would normally validate the purchase with Gumroad's API
        // But since this is a placeholder, we'll just mark it as successful
        
        // Find the payment in our database
        const payment = await storage.getPaymentBySessionId(session_id);
        
        if (payment) {
          // Update payment status
          await storage.updatePaymentStatus(
            session_id,
            "completed",
            undefined // No payment intent for Gumroad
          );
          
          // Mark user as paid
          if (payment.userId) {
            await storage.markUserAsPaid(payment.userId);
          }
        }
        
        // Redirect to success page
        return res.redirect("/");
      } else {
        // Verify the session with Stripe
        const session = await stripe.checkout.sessions.retrieve(session_id);
        
        if (session.payment_status === "paid") {
          // Find the payment in our database
          const payment = await storage.getPaymentBySessionId(session_id);
          
          if (payment) {
            // Update payment status
            await storage.updatePaymentStatus(
              session_id,
              "completed",
              session.payment_intent?.toString()
            );
            
            // Mark user as paid
            if (payment.userId) {
              await storage.markUserAsPaid(payment.userId);
            }
          }
          
          // Redirect to success page
          return res.redirect("/");
        } else {
          return res.status(400).json({ error: "Payment not completed" });
        }
      }
    } catch (error) {
      console.error("Error processing successful checkout:", error);
      return res.status(500).json({ error: "Failed to process payment confirmation" });
    }
  });

  // Stripe webhook handler
  app.post("/api/webhook", async (req: Request, res: Response) => {
    const payload = req.body;
    const sig = req.headers["stripe-signature"] as string;
    
    let event;
    
    try {
      // Verify webhook signature
      event = stripe.webhooks.constructEvent(
        payload,
        sig,
        process.env.STRIPE_WEBHOOK_SECRET || ""
      );
    } catch (err: any) {
      console.error("Webhook signature verification failed:", err);
      return res.status(400).send(`Webhook Error: ${err?.message || 'Unknown error'}`);
    }
    
    // Handle the checkout.session.completed event
    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      
      try {
        // Update payment status
        const payment = await storage.getPaymentBySessionId(session.id);
        
        if (payment) {
          await storage.updatePaymentStatus(
            session.id,
            "completed",
            session.payment_intent?.toString()
          );
          
          // Mark user as paid
          if (payment.userId) {
            await storage.markUserAsPaid(payment.userId);
          }
        }
      } catch (error) {
        console.error("Error processing webhook:", error);
      }
    }
    
    return res.status(200).json({ received: true });
  });

  // Reset purchase (for testing)
  app.post("/api/reset-purchase", async (req: Request, res: Response) => {
    if (req.cookies?.user_id) {
      try {
        const userId = parseInt(req.cookies.user_id);
        if (!isNaN(userId)) {
          // Get the user and reset their paid status
          const user = await storage.getUser(userId);
          if (user) {
            // The storage layer handles the database update
            await storage.updateUserPaidStatus(userId, false);
          }
        }
      } catch (error) {
        console.error("Error resetting purchase:", error);
      }
    }
    
    res.clearCookie("user_id");
    return res.json({ success: true });
  });
  
  // Development bypass for paywall (testing only)
  app.post("/api/dev-bypass-paywall", async (req: Request, res: Response) => {
    try {
      // Clear any existing cookies first to avoid conflicts
      res.clearCookie("user_id");
      
      // Set the special demo user cookie with extended duration (30 days)
      res.cookie("user_id", "demo_user_1", {
        maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "strict",
        path: "/" // Ensure cookie is available for all paths
      });
      
      console.log("🔑 DEVELOPER MODE: Paywall bypassed for testing with cookie:", "demo_user_1");
      
      return res.json({ 
        success: true, 
        message: "Test mode activated: Paywall bypassed. Reload the page to apply changes.",
        userId: "demo_user_1"
      });
    } catch (error) {
      console.error("Bypass error:", error);
      return res.status(500).json({ error: "Failed to bypass paywall" });
    }
  });

  // Generate report endpoint - enhanced with persistent sessions and buffering
  app.post("/api/generate", apiLimiter, requirePurchase, async (req: Request, res: Response) => {
    try {
      const validatedData = reportRequestSchema.parse(req.body);
      const userId = req.cookies.user_id;
      
      // Use environment OpenAI API key (set by admin)
      const openaiApiKey = process.env.OPENAI_API_KEY;
      
      if (!openaiApiKey) {
        return res.status(500).json({ error: "OpenAI API key not configured" });
      }

      // Import enhanced research processor
      const { generateEnhancedResearchReport } = await import('./utils/researchProcessor');
      
      // Start the enhanced generation process with sessions and buffering
      const { sessionId, initialStatus } = await generateEnhancedResearchReport({
        openaiApiKey,
        topic: validatedData.topic,
        wordCount: validatedData.wordCount,
        additionalRequirements: validatedData.additionalRequirements,
        includeReferences: validatedData.includeReferences,
        // Include fact verification options (default to enabled)
        enableFactVerification: validatedData.enableFactVerification !== false,
        verificationLevel: validatedData.verificationLevel || 'medium',
        allowedDomains: validatedData.allowedDomains,
      });
      
      // Store the session ID in the user's record for future reference
      if (userId) {
        // Create an association between the user and this research session
        console.log(`Associating session ${sessionId} with user ${userId}`);
        // In a production environment, we would save this to the database
      }
      
      // Return the session ID and initial status
      return res.json({ 
        sessionId,
        status: initialStatus
      });
      
    } catch (error) {
      console.error("Research generation initiation error:", error);
      
      if (error instanceof ZodError) {
        const validationError = fromZodError(error);
        return res.status(400).json({ error: validationError.message });
      }
      
      return res.status(500).json({ 
        error: error instanceof Error ? error.message : "Failed to start research generation" 
      });
    }
  });
  
  // Get fact verification status endpoint
  app.get("/api/verification-status/:sessionId", requirePurchase, async (req: Request, res: Response) => {
    try {
      const { sessionId } = req.params;
      
      if (!sessionId) {
        return res.status(400).json({ error: "Session ID is required" });
      }
      
      // Import fact verification status getter
      const { getFactVerificationStatus } = await import('./utils/researchProcessor');
      
      // Get the current verification status
      const verificationStatus = await getFactVerificationStatus(sessionId);
      
      return res.json({ verification: verificationStatus });
    } catch (error) {
      console.error("Error retrieving verification status:", error);
      return res.status(500).json({ 
        error: error instanceof Error ? error.message : "Failed to retrieve verification status" 
      });
    }
  });
  
  // Get research generation status endpoint
  app.get("/api/research-status/:sessionId", requirePurchase, async (req: Request, res: Response) => {
    try {
      const { sessionId } = req.params;
      
      if (!sessionId) {
        return res.status(400).json({ error: "Session ID is required" });
      }
      
      // Import research processor
      const { getResearchStatus } = await import('./utils/researchProcessor');
      
      // Get the current status
      const status = getResearchStatus(sessionId);
      
      if (!status) {
        return res.status(404).json({ error: "Research session not found" });
      }
      
      return res.json({ status });
    } catch (error) {
      console.error("Error retrieving research status:", error);
      return res.status(500).json({ 
        error: error instanceof Error ? error.message : "Failed to retrieve research status" 
      });
    }
  });
  
  // Get completed research report endpoint
  app.get("/api/research-report/:sessionId", requirePurchase, async (req: Request, res: Response) => {
    try {
      const { sessionId } = req.params;
      const userId = req.cookies.user_id;
      const includeSummary = req.query.summary === 'true';
      const summaryFormat = (req.query.summaryFormat as 'text' | 'json') || 'text';
      const summaryLength = req.query.summaryLength ? parseInt(req.query.summaryLength as string) : 200;
      
      if (!sessionId) {
        return res.status(400).json({ error: "Session ID is required" });
      }
      
      // Import research processor
      const { getFinalResearchReport } = await import('./utils/researchProcessor');
      
      // Get the final report
      const report = getFinalResearchReport(sessionId);
      
      if (!report) {
        return res.status(404).json({ 
          error: "Report not found or not completed yet" 
        });
      }
      
      // Save completed report to database with user reference
      if (userId && !isNaN(parseInt(userId))) {
        const numericUserId = parseInt(userId);
        console.log(`Saving completed report for user ${userId}, session ${sessionId}`);
        
        try {
          // Get fact verification status if available
          let verificationStatus = report.verification || {
            enabled: false,
            status: '',
            sourcesVerified: 0,
            level: ''
          };
          
          // Calculate total word count
          const totalWordCount = report.sections.reduce((total, section) => {
            const sectionWords = section.content.split(/\s+/).length;
            const subsectionWords = section.subsections 
              ? section.subsections.reduce((subtotal, sub) => {
                  return subtotal + sub.content.split(/\s+/).length;
                }, 0)
              : 0;
            return total + sectionWords + subsectionWords;
          }, 0);
          
          await storage.saveReport({
            userId: numericUserId,
            topic: report.title,
            wordCount: totalWordCount,
            title: report.title,
            includeReferences: report.references.length > 0,
            additionalRequirements: "",
            content: report,
            // Add verification metadata
            verificationEnabled: verificationStatus.enabled,
            verificationLevel: verificationStatus.level,
            verificationSources: verificationStatus.sourcesVerified,
            verificationSessionId: memoryManager.getProgressData(sessionId, 'verificationSessionId')
          });
        } catch (dbError) {
          console.error("Error saving report to database:", dbError);
          // Continue with returning the report even if database save fails
        }
      }
      
      // Optionally generate summary if requested
      let summary = null;
      if (includeSummary) {
        try {
          // Import auto summarizer and output buffer
          const { autoSummarizer } = await import('./utils/autoSummarizer');
          
          // Generate summary using the AutoSummarizer
          const summaryOptions = {
            maxLength: summaryLength,
            format: summaryFormat,
            includeMetadata: true
          };
          
          // Log summary generation for diagnostics - non-critical operation
          try {
            const { taskLogger } = await import('./utils/taskLogger');
            const summaryTaskId = `summarize_report_${sessionId}_${Date.now()}`;
            taskLogger.startTask(summaryTaskId, `Summarize report: ${sessionId}`, sessionId);
            
            // Generate the summary
            summary = autoSummarizer.summarize(report, summaryOptions);
            
            taskLogger.completeTask(summaryTaskId);
          } catch (summaryError) {
            console.error("Error generating summary:", summaryError);
            // If summarization fails, just continue without summary
            // This is a non-critical operation
          }
        } catch (importError) {
          console.error("Error importing summarization modules:", importError);
          // Continue without summary if modules can't be loaded
        }
      }
      
      // Return report with optional summary
      return res.json({ 
        content: report,
        ...(summary && { summary })
      });
    } catch (error) {
      console.error("Error retrieving research report:", error);
      return res.status(500).json({ 
        error: error instanceof Error ? error.message : "Failed to retrieve research report" 
      });
    }
  });

  // Scraping API endpoints
  app.post("/api/scraper/init", requirePurchase, async (req: Request, res: Response) => {
    try {
      // Validate request data
      const validatedData = initScraperSessionSchema.parse(req.body);
      const { userId } = validatedData;
      
      // Initialize a new scraping session
      const sessionId = scraper.initSession(userId);
      
      return res.status(200).json({
        sessionId,
        message: "Scraping session initialized successfully"
      });
    } catch (error) {
      console.error("Error initializing scraping session:", error);
      
      // Handle validation errors specifically
      if (error instanceof ZodError) {
        const validationError = fromZodError(error);
        return res.status(400).json({ 
          error: "Invalid request data", 
          details: validationError.message 
        });
      }
      
      return res.status(500).json({ error: "Failed to initialize scraping session" });
    }
  });
  
  app.post("/api/scraper/scrape", requirePurchase, async (req: Request, res: Response) => {
    try {
      // Validate request data
      const validatedData = scrapeRequestSchema.parse(req.body);
      const { sessionId, url, config } = validatedData;
      
      // Queue a scraping task
      const taskId = scraper.queueScrapingTask(sessionId, url, config);
      
      // Start processing in background
      (async () => {
        await scraper.processAllTasks(sessionId);
      })();
      
      return res.status(200).json({
        taskId,
        message: "Scraping task queued successfully"
      });
    } catch (error) {
      console.error("Error queuing scraping task:", error);
      
      // Handle validation errors specifically
      if (error instanceof ZodError) {
        const validationError = fromZodError(error);
        return res.status(400).json({ 
          error: "Invalid request data", 
          details: validationError.message 
        });
      }
      
      return res.status(500).json({ error: "Failed to queue scraping task" });
    }
  });
  
  app.post("/api/scraper/transform", requirePurchase, async (req: Request, res: Response) => {
    try {
      // Validate request data
      const validatedData = transformRequestSchema.parse(req.body);
      const { sessionId, transformations } = validatedData;
      
      // Queue a transformation task
      const taskId = scraper.queueTransformationTask(sessionId, transformations);
      
      // Start processing in background
      (async () => {
        await scraper.processAllTasks(sessionId);
      })();
      
      return res.status(200).json({
        taskId,
        message: "Transformation task queued successfully"
      });
    } catch (error) {
      console.error("Error queuing transformation task:", error);
      
      // Handle validation errors specifically
      if (error instanceof ZodError) {
        const validationError = fromZodError(error);
        return res.status(400).json({ 
          error: "Invalid request data", 
          details: validationError.message 
        });
      }
      
      return res.status(500).json({ error: "Failed to queue transformation task" });
    }
  });
  
  app.post("/api/scraper/pseudocode", requirePurchase, async (req: Request, res: Response) => {
    try {
      // Validate request data
      const validatedData = pseudocodeRequestSchema.parse(req.body);
      const { sessionId, options } = validatedData;
      
      // Queue a pseudocode generation task
      const taskId = scraper.queuePseudocodeTask(sessionId, options);
      
      // Start processing in background
      (async () => {
        await scraper.processAllTasks(sessionId);
      })();
      
      return res.status(200).json({
        taskId,
        message: "Pseudocode generation task queued successfully"
      });
    } catch (error) {
      console.error("Error queuing pseudocode generation task:", error);
      
      // Handle validation errors specifically
      if (error instanceof ZodError) {
        const validationError = fromZodError(error);
        return res.status(400).json({ 
          error: "Invalid request data", 
          details: validationError.message 
        });
      }
      
      return res.status(500).json({ error: "Failed to queue pseudocode generation task" });
    }
  });
  
  app.post("/api/scraper/render", requirePurchase, async (req: Request, res: Response) => {
    try {
      // Validate request data
      const validatedData = renderRequestSchema.parse(req.body);
      const { sessionId, options } = validatedData;
      
      // Queue a rendering task
      const taskId = scraper.queueRenderingTask(sessionId, options);
      
      // Start processing in background
      (async () => {
        await scraper.processAllTasks(sessionId);
      })();
      
      return res.status(200).json({
        taskId,
        message: "Rendering task queued successfully"
      });
    } catch (error) {
      console.error("Error queuing rendering task:", error);
      
      // Handle validation errors specifically
      if (error instanceof ZodError) {
        const validationError = fromZodError(error);
        return res.status(400).json({ 
          error: "Invalid request data", 
          details: validationError.message 
        });
      }
      
      return res.status(500).json({ error: "Failed to queue rendering task" });
    }
  });
  
  app.get("/api/scraper/status/:sessionId", requirePurchase, async (req: Request, res: Response) => {
    try {
      // Get and validate sessionId from params
      const { sessionId } = req.params;
      
      if (!sessionId) {
        return res.status(400).json({ 
          error: "Invalid session ID",
          details: "Session ID is required" 
        });
      }
      
      // Get session status
      const status = scraper.getSessionStatus(sessionId);
      
      return res.status(200).json(status);
    } catch (error) {
      console.error("Error getting session status:", error);
      
      // Provide more specific error message for session not found
      if (error instanceof Error && error.message.includes('not found')) {
        return res.status(404).json({ 
          error: "Session not found",
          details: error.message 
        });
      }
      
      return res.status(500).json({ error: "Failed to get session status" });
    }
  });
  
  app.get("/api/scraper/results/:sessionId", requirePurchase, async (req: Request, res: Response) => {
    try {
      // Get sessionId from params
      const { sessionId } = req.params;
      
      if (!sessionId) {
        return res.status(400).json({ 
          error: "Invalid session ID",
          details: "Session ID is required" 
        });
      }
      
      // Parse query parameters with defaults
      const includeSummary = req.query.summary === 'true';
      const summaryFormat = (req.query.summaryFormat as 'text' | 'json') || 'text';
      const summaryLength = req.query.summaryLength ? parseInt(req.query.summaryLength as string) : 200;
      
      // Get session progress
      const progress = scraper.getSessionProgress(sessionId);
      
      // Optionally generate summary if requested
      let summary = null;
      if (includeSummary && progress.completed) {
        try {
          // Import auto summarizer
          const { autoSummarizer } = await import('./utils/autoSummarizer');
          
          // Generate summary using the AutoSummarizer
          const summaryOptions = {
            maxLength: summaryLength,
            format: summaryFormat,
            includeMetadata: true
          };
          
          // Log summary generation for diagnostics - non-critical operation
          try {
            const { taskLogger } = await import('./utils/taskLogger');
            const summaryTaskId = `summarize_scraper_${sessionId}_${Date.now()}`;
            taskLogger.startTask(summaryTaskId, `Summarize scraper results: ${sessionId}`, sessionId);
            
            // Generate the summary
            summary = autoSummarizer.summarize(progress.results, summaryOptions);
            
            taskLogger.completeTask(summaryTaskId);
          } catch (summaryError) {
            console.error("Error generating summary for scraper results:", summaryError);
            // If summarization fails, just continue without summary
          }
        } catch (importError) {
          console.error("Error importing summarization modules:", importError);
          // Continue without summary if modules can't be loaded
        }
      }
      
      // Return progress with optional summary
      return res.status(200).json({
        ...progress,
        ...(summary && { summary })
      });
    } catch (error) {
      console.error("Error getting session progress:", error);
      
      // Provide more specific error message for session not found
      if (error instanceof Error && error.message.includes('not found')) {
        return res.status(404).json({ 
          error: "Session not found",
          details: error.message 
        });
      }
      
      return res.status(500).json({ error: "Failed to get session progress" });
    }
  });

  const httpServer = createServer(app);
  return httpServer;
}

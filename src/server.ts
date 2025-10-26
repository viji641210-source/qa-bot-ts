import "dotenv/config";
import express from "express";
import multer from "multer";
import { createChatModel, getModelInfo } from "./model.js";
import { buildQAChain } from "./chain.js";
import { loadDocuments } from "./loaders.js";
import { 
  InvokeSchema, 
  InvokeBody, 
  InvokeResult, 
  FormDataSchema,
  UploadedFile,
  DocumentSource
} from "./types.js";
import { tmpdir } from "os";
import { join } from "path";

const app = express();
app.use(express.json({ limit: "10mb" }));

// Configure multer for file uploads
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
    files: 10 // Max 10 files per request
  }
}).array('files', 10); // Handle multiple files in single 'files' field

// Health check endpoint
app.get("/health", (req, res) => {
  const modelInfo = getModelInfo();
  res.json({
    status: "healthy",
    timestamp: new Date().toISOString(),
    model: modelInfo
  });
});

// Helper to process uploaded files
async function processUploadedFiles(files: Express.Multer.File[]): Promise<DocumentSource[]> {
  return files.map(file => ({
    text: file.buffer.toString('utf8'),
    metadata: {
      filename: file.originalname,
      mimetype: file.mimetype,
      size: file.size
    }
  }));
}

// Handle both JSON and form-data requests
app.post("/search/document", (req, res, next) => {
  upload(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      return res.status(400).json({ 
        error: `File upload error: ${err.message}`,
        code: err.code
      });
    } else if (err) {
      return res.status(500).json({ 
        error: `Unexpected upload error: ${err.message}` 
      });
    }
    next();
  });
}, async (req, res) => {
  const requestId = `req_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  
  try {
    console.log(`\n[${requestId}] === NEW REQUEST RECEIVED ===`);
    console.log(`Timestamp: ${new Date().toISOString()}`);

    let question: string;
    let promptType: string | undefined;
    let documents: DocumentSource[];

    // Handle form-data
    if (req.files?.length) {
      console.log(`Request type: multipart/form-data`);
      if (!req.files?.length) {
        throw new Error("No files were uploaded. Please provide at least one file in the 'files' field.");
      }

      const formData = FormDataSchema.parse({
        question: req.body.question,
        promptType: req.body.promptType as "default" | "detailed" | "concise" | "technical" | undefined
      });

      question = formData.question;
      promptType = formData.promptType;
      documents = await processUploadedFiles(req.files as Express.Multer.File[]);

      console.log(`Uploaded files: ${documents.length}`);
      documents.forEach((doc, i) => {
        console.log(`File ${i + 1}: ${doc.metadata?.filename} (${doc.metadata?.size} bytes)`);
      });
    }
    // Handle JSON
    else {
      console.log(`Request type: application/json`);
      console.log(`Request Body:`, JSON.stringify(req.body, null, 2));

      const parsed = InvokeSchema.parse(req.body as InvokeBody);
      question = parsed.question;
      promptType = parsed.promptType;
      documents = parsed.documents || [{
        path: parsed.documentPath,
        text: parsed.documentText
      }];
    }

    console.log(`[${requestId}] Request validated successfully`);
    console.log(`Question: "${question}"`);
    console.log(`Prompt type: ${promptType || 'default'}`);

    const { combinedContent, sources } = await loadDocuments(documents);

    console.log(`[${requestId}] Documents loaded: ${combinedContent.length} characters total`);

    const modelInfo = getModelInfo();
    console.log(`[${requestId}] Using model: ${modelInfo.provider}/${modelInfo.model}`);

    const model = createChatModel();
    const chain = buildQAChain(model, 
      promptType as "default" | "detailed" | "concise" | "technical" | undefined
    );

    console.log(`[${requestId}] Processing with QA chain...`);
    const startTime = Date.now();

    const output = await chain.invoke({
      document: combinedContent,
      question
    });

    const duration = Date.now() - startTime;
    console.log(`[${requestId}] Chain processing completed in ${duration}ms`);
    console.log(`[${requestId}] Output length: ${output.length} characters`);

    const result: InvokeResult = {
      output,
      model: modelInfo.model,
      provider: modelInfo.provider,
      promptType: promptType || "default",
      sources: sources.map(s => ({
        filename: s.metadata?.filename as string | undefined,
        path: s.metadata?.source as string | undefined,
        type: s.metadata?.type as string | undefined,
        size: s.metadata?.size as number | undefined,
        metadata: s.metadata
      }))
    };

    console.log(`📤 [${requestId}] Sending response to client`);
    console.log(`====================================\n`);

    res.json(result);
  } catch (err: any) {
    console.error(`\n[${requestId}] === REQUEST ERROR ===`);
    console.error(`Error:`, err.message ?? String(err));
    console.error(`Stack:`, err.stack);
    console.error(`====================================\n`);

    res.status(400).json({ error: err.message ?? String(err) });
  }
});

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? "localhost";
const serverUrl = process.env.SERVER_URL ?? `http://${host}:${port}`;

app.listen(port, () => {
  const modelInfo = getModelInfo();
  console.log(`QA Bot API listening on ${serverUrl}`);
  console.log(`Provider: ${modelInfo.provider}`);
  console.log(`Model: ${modelInfo.model}`);
  console.log(`Temperature: ${modelInfo.temperature}`);
});

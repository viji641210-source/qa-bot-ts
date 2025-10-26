import { z } from "zod";

// Schema for individual document sources (for JSON requests)
const DocumentSourceSchema = z.object({
  path: z.string().optional(),
  text: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
}).refine(
  v => !!(v.path || v.text),
  { message: "Each document source must provide either path or text" }
);

// Schema for form-data file uploads
export interface UploadedFile {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

// Schema for JSON request body
export const InvokeSchema = z.object({
  question: z.string().min(1),
  documents: z.array(DocumentSourceSchema).min(1).optional(),
  // Maintaining backward compatibility
  documentPath: z.string().optional(),
  documentText: z.string().optional(),
  promptType: z.enum(["default", "detailed", "concise", "technical"]).optional()
}).refine(
  v => !!(v.documents?.length || v.documentPath || v.documentText),
  { message: "Provide either documents array, documentPath, or documentText" }
).transform(v => {
  // Transform legacy fields into documents array format
  if (!v.documents && (v.documentPath || v.documentText)) {
    v.documents = [{
      path: v.documentPath,
      text: v.documentText
    }];
  }
  return v;
});

// Schema for form-data request
export const FormDataSchema = z.object({
  question: z.string().min(1),
  promptType: z.enum(["default", "detailed", "concise", "technical"]).optional(),
});

export type DocumentSource = z.infer<typeof DocumentSourceSchema>;
export type InvokeBody = z.infer<typeof InvokeSchema>;
export type FormDataBody = z.infer<typeof FormDataSchema>;

export type InvokeResult = {
  output: string;
  model: string;
  provider: string;
  promptType: string;
  // Add sources info to help trace which documents contributed to answer
  sources?: Array<{
    filename?: string;
    path?: string;
    type?: string;
    size?: number;
    metadata?: Record<string, unknown>;
  }>;
};

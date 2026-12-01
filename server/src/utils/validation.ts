import mongoose from "mongoose";
import { Request, Response } from "express";
import { z, ZodSchema } from "zod";

export const objectIdSchema = z
  .string()
  .trim()
  .refine((value) => mongoose.isValidObjectId(value), "Invalid ObjectId");

export const mongoBackedSessionIdSchema = objectIdSchema;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const messageIdSchema = z
  .string()
  .trim()
  .refine(
    (value) => mongoose.isValidObjectId(value) || UUID_REGEX.test(value),
    "Invalid message ID"
  );

export const anySessionIdSchema = z
  .string()
  .trim()
  .min(1)
  .refine(
    (value) =>
      mongoose.isValidObjectId(value) ||
      UUID_REGEX.test(value) ||
      value.startsWith("global-") ||
      value.startsWith("telegram-") ||
      value.startsWith("wearos-"),
    "Invalid sessionId"
  );

export function parseSchema<T>(
  schema: ZodSchema<T>,
  input: unknown,
  res: Response
): T | null {
  const result = schema.safeParse(input);
  if (!result.success) {
    res.status(400).json({
      message: "Validation failed",
      errors: result.error.flatten(),
    });
    return null;
  }

  return result.data;
}

export function getRequestMeta(req: Request): { ip?: string; userAgent?: string } {
  return {
    ip: req.ip || req.socket.remoteAddress || undefined,
    userAgent: req.get("user-agent") || undefined,
  };
}

export function parseCookies(header?: string): Record<string, string> {
  if (!header) {
    return {};
  }

  return header.split(";").reduce<Record<string, string>>((acc, cookiePart) => {
    const [rawKey, ...valueParts] = cookiePart.trim().split("=");
    if (!rawKey) {
      return acc;
    }
    acc[rawKey] = decodeURIComponent(valueParts.join("="));
    return acc;
  }, {});
}

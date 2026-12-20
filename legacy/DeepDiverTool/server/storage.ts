import { InsertUser, InsertPayment, InsertReport, User, Payment, Report } from "@shared/schema";
import { db } from "./db";
import { eq } from "drizzle-orm";
import { users, payments, reports } from "@shared/schema";

export interface IStorage {
  // User methods
  getUser(id: number): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  markUserAsPaid(userId: number): Promise<User>;
  updateUserPaidStatus(userId: number, status: boolean): Promise<User>;
  
  // Payment methods
  savePayment(payment: InsertPayment): Promise<Payment>;
  getPaymentBySessionId(sessionId: string): Promise<Payment | undefined>;
  updatePaymentStatus(sessionId: string, status: string, paymentIntentId?: string): Promise<Payment>;
  
  // Report methods
  saveReport(report: InsertReport): Promise<Report>;  
  getReport(id: number): Promise<Report | undefined>;
  getReportsByUserId(userId: number): Promise<Report[]>;
}

// Database storage implementation
export class DatabaseStorage implements IStorage {
  // User methods
  async getUser(id: number): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.email, email));
    return user;
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const [user] = await db.insert(users).values(insertUser).returning();
    return user;
  }

  async markUserAsPaid(userId: number): Promise<User> {
    const [user] = await db
      .update(users)
      .set({ hasPaid: true })
      .where(eq(users.id, userId))
      .returning();
    return user;
  }

  async updateUserPaidStatus(userId: number, status: boolean): Promise<User> {
    const [user] = await db
      .update(users)
      .set({ hasPaid: status })
      .where(eq(users.id, userId))
      .returning();
    return user;
  }

  // Payment methods
  async savePayment(payment: InsertPayment): Promise<Payment> {
    const [result] = await db.insert(payments).values(payment).returning();
    return result;
  }

  async getPaymentBySessionId(sessionId: string): Promise<Payment | undefined> {
    const [payment] = await db
      .select()
      .from(payments)
      .where(eq(payments.stripeSessionId, sessionId));
    return payment;
  }

  async updatePaymentStatus(
    sessionId: string, 
    status: string, 
    paymentIntentId?: string
  ): Promise<Payment> {
    const updateValues: Partial<Payment> = { status };
    if (paymentIntentId) {
      updateValues.stripePaymentIntentId = paymentIntentId;
    }
    
    const [payment] = await db
      .update(payments)
      .set(updateValues)
      .where(eq(payments.stripeSessionId, sessionId))
      .returning();
    return payment;
  }

  // Report methods
  async saveReport(report: InsertReport): Promise<Report> {
    const [result] = await db.insert(reports).values(report).returning();
    return result;
  }

  async getReport(id: number): Promise<Report | undefined> {
    const [report] = await db.select().from(reports).where(eq(reports.id, id));
    return report;
  }

  async getReportsByUserId(userId: number): Promise<Report[]> {
    return db.select().from(reports).where(eq(reports.userId, userId));
  }
}

export const storage = new DatabaseStorage();

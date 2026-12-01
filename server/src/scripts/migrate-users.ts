/**
 * Migration script: Backfill existing users with role, plan, status fields.
 * All existing users get status:'approved' so nobody is locked out.
 * The user matching ADMIN_EMAIL is promoted to admin.
 *
 * Run: npx ts-node server/src/scripts/migrate-users.ts
 */
import dotenv from "dotenv";
import mongoose from "mongoose";
import path from "path";

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

import User from "../models/user.model";

async function migrate() {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) {
    console.error("MONGODB_URI not set in environment");
    process.exit(1);
  }

  await mongoose.connect(mongoUri);
  console.log("Connected to MongoDB");

  // Backfill all users missing the new fields
  const result = await User.updateMany(
    { status: { $exists: false } },
    {
      $set: {
        role: "user",
        plan: "free",
        status: "approved",
      },
    }
  );
  console.log(`Updated ${result.modifiedCount} users with default fields`);

  // Also fix users that have the fields but might be in unexpected states
  const resultExisting = await User.updateMany(
    { status: { $exists: true }, role: { $exists: false } },
    { $set: { role: "user", plan: "free" } }
  );
  if (resultExisting.modifiedCount > 0) {
    console.log(
      `Fixed ${resultExisting.modifiedCount} users with partial fields`
    );
  }

  // Promote ADMIN_EMAIL to admin
  const adminEmail = process.env.ADMIN_EMAIL;
  if (adminEmail) {
    const adminResult = await User.updateOne(
      { email: adminEmail.toLowerCase() },
      {
        $set: {
          role: "admin",
          status: "approved",
        },
      }
    );
    if (adminResult.modifiedCount > 0) {
      console.log(`Promoted ${adminEmail} to admin`);
    } else {
      console.warn(
        `ADMIN_EMAIL=${adminEmail} not found in database. Register this user first.`
      );
    }
  } else {
    console.log("No ADMIN_EMAIL set, skipping admin promotion");
  }

  await mongoose.disconnect();
  console.log("Migration complete");
}

migrate().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});

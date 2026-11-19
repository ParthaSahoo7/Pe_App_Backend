import 'dotenv/config';
import mongoose from 'mongoose';
import UserAuth from '../src/models/UserAuth.js';
import UserProfile from '../src/models/UserProfile.js';

const email = (process.argv[2] || process.env.ADMIN_EMAIL || 'admin@pe.com').trim().toLowerCase();
const password = process.argv[3] || process.env.ADMIN_PASSWORD || 'Admin@123456';
const username = (process.argv[4] || process.env.ADMIN_USERNAME || 'admin').trim().toLowerCase();

async function seedAdmin() {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) {
    console.error('❌ MONGODB_URI is not set in environment.');
    process.exit(1);
  }

  console.log('🔄 Connecting to MongoDB...');
  await mongoose.connect(mongoUri, { autoIndex: false });
  console.log('✅ Connected.');

  try {
    let user = await UserAuth.findOne({ email });

    if (user) {
      console.log(`ℹ️  Existing account found for ${email}. Updating to admin...`);
      user.role = 'admin';
      user.isEmailVerified = true;
      user.isDeleted = false;
      user.isDeactivated = false;
      user.isBan = false;
      user.password = password; // pre-save hook will hash with argon2
      await user.save();
      console.log(`✅ Admin account updated successfully.`);
    } else {
      // Check if username is already taken
      const existingUsername = await UserAuth.findOne({ username });
      const finalUsername = existingUsername ? `${username}_${Date.now().toString().slice(-4)}` : username;

      console.log(`ℹ️  Creating new admin user: ${email} (username: ${finalUsername})...`);
      user = new UserAuth({
        username: finalUsername,
        email,
        password,
        role: 'admin',
        isEmailVerified: true,
        isDeleted: false,
        isDeactivated: false,
        isBan: false,
      });
      await user.save();
      console.log(`✅ Admin account created successfully.`);
    }

    // Ensure UserProfile exists and has role 'admin'
    await UserProfile.findOneAndUpdate(
      { userId: user._id },
      {
        $set: {
          role: 'admin',
          isVerified: true,
          status: 'active',
        },
      },
      { upsert: true, new: true }
    );
    console.log(`✅ UserProfile synchronized for admin.`);

    console.log('\n===========================================');
    console.log('🔑 Admin Credentials:');
    console.log(`   Email:    ${email}`);
    console.log(`   Password: ${password}`);
    console.log(`   Role:     ${user.role}`);
    console.log(`   Verified: ${user.isEmailVerified}`);
    console.log('===========================================\n');
  } finally {
    await mongoose.disconnect();
    console.log('🔌 Disconnected from MongoDB.');
  }
}

seedAdmin().catch((err) => {
  console.error('❌ Error seeding admin:', err);
  process.exit(1);
});

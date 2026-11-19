import 'dotenv/config';
import { S3Client, PutBucketCorsCommand, GetBucketCorsCommand } from '@aws-sdk/client-s3';

const s3 = new S3Client({
  region: process.env.AWS_REGION || 'us-east-2',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
});

const corsRules = [
  {
    AllowedHeaders: ['*'],
    AllowedMethods: ['GET', 'PUT', 'POST', 'DELETE', 'HEAD'],
    AllowedOrigins: [
      'http://localhost:5173',
      'http://localhost:3000',
      'http://localhost:3003',
      'http://localhost:8081',
      '*', // Allows development and mobile web previews
    ],
    ExposeHeaders: [
      'ETag',
      'x-amz-server-side-encryption',
      'x-amz-request-id',
      'x-amz-id-2',
    ],
    MaxAgeSeconds: 3600,
  },
];

async function updateCors() {
  const bucketName = process.env.AWS_S3_BUCKET || 'music-app-media-output';
  console.log(`Setting CORS on bucket "${bucketName}" in region "${process.env.AWS_REGION || 'us-east-2'}"...`);

  try {
    await s3.send(
      new PutBucketCorsCommand({
        Bucket: bucketName,
        CORSConfiguration: {
          CORSRules: corsRules,
        },
      })
    );
    console.log(`✅ S3 CORS configuration applied successfully to "${bucketName}"!`);

    const result = await s3.send(new GetBucketCorsCommand({ Bucket: bucketName }));
    console.log('Current CORS Rules:', JSON.stringify(result.CORSRules, null, 2));
  } catch (error) {
    console.error('❌ Failed to update CORS configuration:', error.message);
    if (error.Code === 'AccessDenied' || error.name === 'AccessDenied') {
      console.error('Note: Your IAM User may lack the "s3:PutBucketCORS" permission.');
    }
    process.exit(1);
  }
}

updateCors();

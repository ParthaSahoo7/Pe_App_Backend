const AWS = require('aws-sdk');
const { v4: uuidv4 } = require('uuid');
const { S3Client, CreateMultipartUploadCommand, UploadPartCommand, CompleteMultipartUploadCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const Media = require('../../models/Media');
const MediaVariant = require('../../models/MediaVariant');
const { createRequestLogger } = require('../../utils/requestLogger');

const s3 = new S3Client({
  region: process.env.AWS_REGION,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
});

const mediaConvert = new AWS.MediaConvert({
  endpoint: process.env.AWS_MEDIACONVERT_ENDPOINT,
  accessKeyId: process.env.AWS_ACCESS_KEY_ID,
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  region: process.env.AWS_REGION,
});

const initiateUpload = async (userId, { filename, contentType }) => {
  const log = createRequestLogger({ userId });
  log.info(`Initiating multipart upload for file: ${filename}`);

  const key = `uploads/${userId}/${uuidv4()}/${filename}`;

  const command = new CreateMultipartUploadCommand({
    Bucket: process.env.AWS_S3_BUCKET,
    Key: key,
    ContentType: contentType,
  });

  const result = await s3.send(command);

  const media = new Media({
    uploadedBy: userId,
    uploaderType: 'user',
    s3KeyOriginal: key,
    transcodingStatus: 'pending',
    uploadId: result.UploadId, // Store uploadId
  });

  await media.save();
  log.info(`Media metadata saved for mediaId: ${media._id}`);

  return { mediaId: media._id, uploadId: result.UploadId, key };
};

const getPresignedUrls = async (userId, mediaId, totalParts) => {
  const log = createRequestLogger({ userId });
  log.info(`Generating presigned URLs for mediaId: ${mediaId}, totalParts: ${totalParts}`);

  const media = await Media.findById(mediaId);
  if (!media || media.uploadedBy.toString() !== userId.toString()) {
    throw new Error('Media not found or unauthorized');
  }

  const urls = [];
  for (let partNumber = 1; partNumber <= totalParts; partNumber++) {
    const command = new UploadPartCommand({
      Bucket: process.env.AWS_S3_BUCKET,
      Key: media.s3KeyOriginal,
      UploadId: media.uploadId,
      PartNumber: partNumber,
    });

    const url = await getSignedUrl(s3, command, { expiresIn: 3600 });
    urls.push({ partNumber, url });
  }

  log.info(`Generated ${urls.length} presigned URLs`);
  return urls;
};

const completeUpload = async (userId, mediaId, { duration, title, description, type, visibility, genres, tags, language, ageRating, parts }) => {
  const log = createRequestLogger({ userId });
  log.info(`Completing multipart upload for mediaId: ${mediaId}`);

  const media = await Media.findById(mediaId);
  if (!media || media.uploadedBy.toString() !== userId.toString()) {
    throw new Error('Media not found or unauthorized');
  }

  const completeCommand = new CompleteMultipartUploadCommand({
    Bucket: process.env.AWS_S3_BUCKET,
    Key: media.s3KeyOriginal,
    UploadId: media.uploadId,
    MultipartUpload: { Parts: parts },
  });

  await s3.send(completeCommand);

  media.title = title;
  media.description = description;
  media.type = type;
  media.visibility = visibility || 'public';
  media.genres = genres || [];
  media.tags = tags || [];
  media.language = language;
  media.ageRating = ageRating;
  media.duration = duration;
  media.transcodingStatus = 'processing';
  await media.save();

  const job = await createMediaConvertJob(media);
  media.mediaConvertJobId = job.Job.Id;
  await media.save();

  log.info(`MediaConvert job created: ${job.Job.Id}`);
  return media;
};

const createMediaConvertJob = async (media) => {
  const outputS3Prefix = `transcoded/${media._id}/`;
  const settings = {
    TimecodeConfig: { Source: 'ZEROBASED' },
    OutputGroups: [
      {
        Name: 'HLS Group',
        OutputGroupSettings: {
          Type: 'HLS_GROUP_SETTINGS',
          HlsGroupSettings: {
            Destination: `s3://${process.env.AWS_S3_BUCKET}/${outputS3Prefix}`,
            SegmentDuration: 6,
            MinSegmentLength: 0,
          },
        },
        Outputs: [
          {
            NameModifier: '_240p',
            VideoDescription: {
              Width: 426,
              Height: 240,
              CodecSettings: {
                Codec: 'H_264',
                H264Settings: {
                  RateControlMode: 'QVBR',
                  MaxBitrate: 500000,
                },
              },
            },
            AudioDescriptions: [
              {
                CodecSettings: {
                  Codec: 'AAC',
                  AacSettings: {
                    Bitrate: 96000,
                    CodingMode: 'CODING_MODE_2_0',
                    SampleRate: 48000,
                  },
                },
              },
            ],
            ContainerSettings: {
              Container: 'M3U8',
              M3u8Settings: {
                AudioFramesPerPes: 4,
                PcrControl: 'PCR_EVERY_PES_PACKET',
              },
            },
          },
          {
            NameModifier: '_480p',
            VideoDescription: {
              Width: 854,
              Height: 480,
              CodecSettings: {
                Codec: 'H_264',
                H264Settings: {
                  RateControlMode: 'QVBR',
                  MaxBitrate: 1000000,
                },
              },
            },
            AudioDescriptions: [
              {
                CodecSettings: {
                  Codec: 'AAC',
                  AacSettings: {
                    Bitrate: 96000,
                    CodingMode: 'CODING_MODE_2_0',
                    SampleRate: 48000,
                  },
                },
              },
            ],
            ContainerSettings: {
              Container: 'M3U8',
              M3u8Settings: {
                AudioFramesPerPes: 4,
                PcrControl: 'PCR_EVERY_PES_PACKET',
              },
            },
          },
          {
            NameModifier: '_720p',
            VideoDescription: {
              Width: 1280,
              Height: 720,
              CodecSettings: {
                Codec: 'H_264',
                H264Settings: {
                  RateControlMode: 'QVBR',
                  MaxBitrate: 2500000,
                },
              },
            },
            AudioDescriptions: [
              {
                CodecSettings: {
                  Codec: 'AAC',
                  AacSettings: {
                    Bitrate: 96000,
                    CodingMode: 'CODING_MODE_2_0',
                    SampleRate: 48000,
                  },
                },
              },
            ],
            ContainerSettings: {
              Container: 'M3U8',
              M3u8Settings: {
                AudioFramesPerPes: 4,
                PcrControl: 'PCR_EVERY_PES_PACKET',
              },
            },
          },
          {
            NameModifier: '_1080p',
            VideoDescription: {
              Width: 1920,
              Height: 1080,
              CodecSettings: {
                Codec: 'H_264',
                H264Settings: {
                  RateControlMode: 'QVBR',
                  MaxBitrate: 5000000,
                },
              },
            },
            AudioDescriptions: [
              {
                CodecSettings: {
                  Codec: 'AAC',
                  AacSettings: {
                    Bitrate: 96000,
                    CodingMode: 'CODING_MODE_2_0',
                    SampleRate: 48000,
                  },
                },
              },
            ],
            ContainerSettings: {
              Container: 'M3U8',
              M3u8Settings: {
                AudioFramesPerPes: 4,
                PcrControl: 'PCR_EVERY_PES_PACKET',
              },
            },
          },
        ],
      },
    ],
    Inputs: [
      {
        FileInput: `s3://${process.env.AWS_S3_BUCKET}/${media.s3KeyOriginal}`,
        AudioSelectors: {
          'Audio Selector 1': {
            DefaultSelection: 'DEFAULT',
          },
        },
      },
    ],
  };

  const params = {
    Role: process.env.AWS_MEDIACONVERT_ROLE,
    Settings: settings,
    Queue: process.env.AWS_MEDIACONVERT_QUEUE,
    UserMetadata: {
      mediaId: media._id.toString(),
    },
  };

  return await mediaConvert.createJob(params).promise();
};

const saveMediaVariants = async (mediaId, jobOutput) => {
  const log = createRequestLogger({ mediaId });
  log.info(`Saving media variants for mediaId: ${mediaId}`);

  const media = await Media.findById(mediaId);
  if (!media) {
    throw new Error('Media not found');
  }

  const variants = [
    {
      resolution: '240p',
      streamUrl: `${process.env.AWS_S3_BUCKET_URL}/transcoded/${mediaId}/output_240p.m3u8`,
      format: 'hls',
      bitrate: 500,
    },
    {
      resolution: '480p',
      streamUrl: `${process.env.AWS_S3_BUCKET_URL}/transcoded/${mediaId}/output_480p.m3u8`,
      format: 'hls',
      bitrate: 1000,
    },
    {
      resolution: '720p',
      streamUrl: `${process.env.AWS_S3_BUCKET_URL}/transcoded/${mediaId}/output_720p.m3u8`,
      format: 'hls',
      bitrate: 2500,
    },
    {
      resolution: '1080p',
      streamUrl: `${process.env.AWS_S3_BUCKET_URL}/transcoded/${mediaId}/output_1080p.m3u8`,
      format: 'hls',
      bitrate: 5000,
    },
  ];

  for (const variant of variants) {
    const mediaVariant = new MediaVariant({
      mediaId,
      ...variant,
    });
    await mediaVariant.save();
    log.info(`Saved variant: ${variant.resolution}`);
  }

  media.transcodingStatus = 'completed';
  await media.save();

  return variants;
};

const getMediaAccessUrl = async (userId, mediaId, variantResolution) => {
  const log = createRequestLogger({ userId });
  log.info(`Generating media access URL for mediaId: ${mediaId}, resolution: ${variantResolution || 'original'}`);

  const media = await Media.findById(mediaId);
  if (!media || (media.visibility !== 'public' && media.uploadedBy.toString() !== userId.toString())) {
    throw new Error('Media not found or unauthorized');
  }

  let s3Key;
  if (variantResolution) {
    const variant = await MediaVariant.findOne({ mediaId, resolution: variantResolution });
    if (!variant) {
      throw new Error('Media variant not found');
    }
    s3Key = variant.streamUrl.replace(`${process.env.AWS_S3_BUCKET_URL}/`, '');
  } else {
    s3Key = media.s3KeyOriginal;
  }

  const s3Legacy = new AWS.S3({
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    region: process.env.AWS_REGION,
  });

  const params = {
    Bucket: process.env.AWS_S3_BUCKET,
    Key: s3Key,
    Expires: 3600,
  };

  const accessUrl = await s3Legacy.getSignedUrlPromise('getObject', params);
  log.info(`Media access URL generated for s3://${process.env.AWS_S3_BUCKET}/${s3Key}`);

  return accessUrl;
};

const getAllMedia = async (userId, queryParams) => {
  const log = createRequestLogger({ userId });
  log.info('Fetching all media for user');

  const { visibility, type, genres } = queryParams;
  const query = { uploadedBy: userId };

  if (visibility) query.visibility = visibility;
  if (type) query.type = type;
  if (genres) query.genres = { $in: genres.split(',') };

  return await Media.find(query).populate('uploadedBy', 'username email');
};

const getMediaById = async (userId, mediaId) => {
  const log = createRequestLogger({ userId });
  log.info(`Fetching media by ID: ${mediaId}`);

  const media = await Media.findById(mediaId).populate('uploadedBy', 'username email');
  if (!media || (media.visibility !== 'public' && media.uploadedBy.toString() !== userId.toString())) {
    throw new Error('Media not found or unauthorized');
  }
  return media;
};

const updateMedia = async (userId, mediaId, updateData) => {
  const log = createRequestLogger({ userId });
  log.info(`Updating media: ${mediaId}`);

  const media = await Media.findById(mediaId);
  if (!media || media.uploadedBy.toString() !== userId.toString()) {
    throw new Error('Media not found or unauthorized');
  }

  Object.assign(media, updateData);
  await media.save();
  return media;
};

const deleteMedia = async (userId, mediaId) => {
  const log = createRequestLogger({ userId });
  log.info(`Deleting media: ${mediaId}`);

  const media = await Media.findById(mediaId);
  if (!media || media.uploadedBy.toString() !== userId.toString()) {
    throw new Error('Media not found or unauthorized');
  }

  const s3Legacy = new AWS.S3({
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    region: process.env.AWS_REGION,
  });

  await s3Legacy.deleteObject({
    Bucket: process.env.AWS_S3_BUCKET,
    Key: media.s3KeyOriginal,
  }).promise();

  await MediaVariant.deleteMany({ mediaId });
  await media.deleteOne();

  return { message: 'Media deleted successfully' };
};

module.exports = {
  initiateUpload,
  getPresignedUrls,
  completeUpload,
  saveMediaVariants,
  getMediaAccessUrl,
  getAllMedia,
  getMediaById,
  updateMedia,
  deleteMedia,
};
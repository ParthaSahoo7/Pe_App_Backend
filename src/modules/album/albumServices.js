import { S3Client } from '@aws-sdk/client-s3';
import Album from '../../models/Album.js';
import Media from '../../models/Media.js';
import Artist from '../../models/Artist.js';
import SavedAlbum from '../../models/SavedAlbum.js';
import Product from '../../models/Products.js';
import { publicAlbum, publicMedia } from '../../domain/catalog.js';
import { normalizeAlbumType, summarizeAlbumTracks } from '../../domain/albumCatalog.js';
import { resolveAccessibleImageUrl } from '../../utils/s3ImageUrl.js';
import { httpError } from '../../utils/security.js';

let cachedS3Client = null;
function getS3Client() {
  if (cachedS3Client) return cachedS3Client;
  const region = process.env.AWS_REGION?.trim();
  if (!region) return null;
  cachedS3Client = new S3Client({ region });
  return cachedS3Client;
}

export async function resolveAlbumCover(album) {
  if (!album || typeof album !== 'object') return album;
  if (!album.coverUrl) return album;
  return {
    ...album,
    coverUrl: await resolveAccessibleImageUrl(album.coverUrl, getS3Client()),
  };
}

export async function resolveAlbumListCovers(albums = []) {
  return Promise.all((Array.isArray(albums) ? albums : []).map(resolveAlbumCover));
}

export async function hydrateAlbumListMetrics(albums = []) {
  const list = Array.isArray(albums) ? albums : [];
  if (!list.length) return [];

  const mediaIds = [];
  for (const alb of list) {
    for (const entry of alb?.tracks || []) {
      if (entry?.mediaId) mediaIds.push(entry.mediaId);
    }
  }

  let byId = new Map();
  if (mediaIds.length > 0) {
    const mediaList = await Media.find({ _id: { $in: mediaIds }, isDeleted: { $ne: true } })
      .select('title duration isPremium downloadEnabled thumbnailUrl discNumber trackNumber')
      .lean();
    byId = new Map(mediaList.map((m) => [String(m._id), m]));
  }

  const hydrated = list.map((alb) => {
    const summary = summarizeAlbumTracks(alb?.tracks || [], byId);
    const hasEntries = (alb?.tracks || []).length > 0;
    return {
      ...alb,
      artistName: alb.artistName || alb.artist?.name || '',
      coverUrl: alb.coverUrl || summary.tracks[0]?.thumbnailUrl || '',
      trackCount: hasEntries ? summary.trackCount : (alb.trackCount || 0),
      totalDuration: summary.totalDuration > 0 ? summary.totalDuration : (alb.totalDuration || 0),
      isPremium: hasEntries ? summary.isPremium : Boolean(alb.isPremium),
      hasPremiumTracks: hasEntries ? summary.hasPremiumTracks : Boolean(alb.isPremium),
      downloadEnabled: hasEntries ? summary.downloadEnabled : (alb.downloadEnabled !== false),
    };
  });

  return resolveAlbumListCovers(hydrated);
}

export async function recalculateAlbumMetrics(albumDoc, session = null) {
  if (!albumDoc) return null;
  const mediaIds = (albumDoc.tracks || []).map((t) => t.mediaId).filter(Boolean);
  const query = Media.find({ _id: { $in: mediaIds }, isDeleted: { $ne: true } })
    .select('title duration isPremium downloadEnabled thumbnailUrl reviewStatus transcodingStatus isPublished discNumber trackNumber')
    .lean();
  if (session) query.session(session);
  const mediaList = await query;
  const byId = new Map(mediaList.map((m) => [String(m._id), m]));

  // Keep only non-deleted media IDs and normalize contiguous track numbers within each disc
  const filteredEntries = (albumDoc.tracks || []).filter((t) => byId.has(String(t.mediaId)));
  const summary = summarizeAlbumTracks(filteredEntries, byId);

  albumDoc.tracks = summary.tracks.map((t, idx) => ({
    mediaId: t._id,
    discNumber: t.discNumber || 1,
    trackNumber: t.trackNumber || idx + 1,
  }));
  albumDoc.trackCount = summary.trackCount;
  albumDoc.totalDuration = summary.totalDuration;
  albumDoc.isPremium = summary.isPremium;
  albumDoc.downloadEnabled = summary.downloadEnabled;
  if (!albumDoc.coverUrl && summary.tracks[0]?.thumbnailUrl) {
    albumDoc.coverUrl = summary.tracks[0].thumbnailUrl;
  }

  return summary;
}

export async function listPublicAlbums({ page = 1, limit = 20, type = '', artistId = '', search = '', sort = 'latest' } = {}) {
  const cleanPage = Math.max(1, parseInt(page, 10) || 1);
  const cleanLimit = Math.min(60, Math.max(1, parseInt(limit, 10) || 20));
  const query = { ...publicAlbum() };

  if (type && ['album', 'ep', 'single', 'compilation'].includes(type)) {
    query.albumType = normalizeAlbumType(type);
  }
  if (artistId) {
    query.artist = artistId;
  }
  if (typeof search === 'string' && search.trim()) {
    const escaped = search.trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    query.$or = [
      { title: { $regex: escaped, $options: 'i' } },
      { artistName: { $regex: escaped, $options: 'i' } },
    ];
  }

  const sortOrder =
    sort === 'trending'
      ? { editorialPriority: -1, playCount: -1, releaseDate: -1, _id: -1 }
      : { editorialPriority: -1, releaseDate: -1, _id: -1 };
  const rows = await Album.find(query)
    .populate('artist', 'name profilePicture')
    .sort(sortOrder)
    .skip((cleanPage - 1) * cleanLimit)
    .limit(cleanLimit)
    .lean();

  return hydrateAlbumListMetrics(
    rows.map((a) => ({
      ...a,
      artistName: a.artistName || a.artist?.name || '',
    }))
  );
}

export async function getArtistPublicAlbums(artistId) {
  const rows = await Album.find({ ...publicAlbum(), artist: artistId })
    .sort({ releaseDate: -1, _id: -1 })
    .lean();
  return hydrateAlbumListMetrics(rows);
}

export async function getPublicAlbumById(albumId, userId = null) {
  const album = await Album.findOne({ _id: albumId, ...publicAlbum() })
    .populate('artist', 'name bio profilePicture genres')
    .lean();
  if (!album) {
    throw httpError(404, 'Album not found.');
  }

  const trackIds = (album.tracks || []).map((t) => t.mediaId).filter(Boolean);
  const mediaDocs = await Media.find({ _id: { $in: trackIds }, ...publicMedia() })
    .select('-s3KeyOriginal -downloadS3Key -mediaUrl -uploadId -mediaConvertJobId -reviewNote -reviewedBy')
    .populate('artist', 'name profilePicture')
    .populate('uploadedBy', 'username')
    .lean();
  const byId = new Map(mediaDocs.map((m) => [String(m._id), m]));

  const summary = summarizeAlbumTracks(album.tracks || [], byId);
  const resolvedCover = await resolveAccessibleImageUrl(
    album.coverUrl || summary.tracks[0]?.thumbnailUrl || '',
    getS3Client()
  );

  const enrichedTracks = await Promise.all(
    summary.tracks.map(async (track) => {
      const thumb = track.thumbnailUrl
        ? await resolveAccessibleImageUrl(track.thumbnailUrl, getS3Client())
        : '';
      const trackTitle = track.title || track.name || 'Untitled Track';
      const resolvedArtistName =
        track.artist?.name || track.artistName || track.name || album.artistName || album.artist?.name || '';
      return {
        ...track,
        title: trackTitle,
        thumbnailUrl: thumb || '',
        artistName: resolvedArtistName,
        albumId: String(album._id),
        albumTitle: album.title,
      };
    })
  );

  const [isSaved, moreByArtistRaw, relatedProducts] = await Promise.all([
    userId ? SavedAlbum.exists({ userId, albumId: album._id }) : false,
    album.artist?._id
      ? Album.find({
          ...publicAlbum(),
          artist: album.artist._id,
          _id: { $ne: album._id },
        })
          .sort({ releaseDate: -1 })
          .limit(10)
          .lean()
      : [],
    Array.isArray(album.relatedProductIds) && album.relatedProductIds.length > 0
      ? Product.find({ _id: { $in: album.relatedProductIds }, isActive: { $ne: false } })
          .select('name description price compareAtPrice images stock category')
          .limit(10)
          .lean()
      : [],
  ]);

  const moreByArtist = await resolveAlbumListCovers(moreByArtistRaw);

  return {
    album: {
      ...album,
      coverUrl: resolvedCover,
      artistName: album.artistName || album.artist?.name || '',
      trackCount: summary.trackCount,
      totalDuration: summary.totalDuration,
      isPremium: summary.isPremium,
      hasPremiumTracks: summary.hasPremiumTracks,
      downloadEnabled: summary.downloadEnabled,
      downloadableTrackCount: summary.downloadableTrackCount,
    },
    tracks: enrichedTracks,
    isSaved: Boolean(isSaved),
    moreByArtist,
    relatedProducts,
  };
}

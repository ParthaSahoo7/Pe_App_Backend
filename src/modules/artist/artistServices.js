import {publicMedia} from '../../domain/catalog.js';
// const mongoose = require('mongoose');
// const Artist = require('../../models/Artist');
// const UserAuth = require('../../models/UserAuth');
// const Media = require('../../models/Media');
// const UserFollowArtist = require('../../models/UserFollowArtist');
// const { createRequestLogger } = require('../../utils/requestLogger');
import mongoose from 'mongoose';
import Artist from '../../models/Artist.js';
import UserAuth from '../../models/UserAuth.js';
import Media from '../../models/Media.js';
import UserFollowArtist from '../../models/UserFollowArtist.js';
import { createRequestLogger } from '../../utils/requestLogger.js';


const getAllArtists = async (userId) => {
  const log = createRequestLogger({ userId });
  log.info('Fetching all artists for user');

  try {
    // Get IDs of artists followed by the user
    const followedArtists = await UserFollowArtist.find({ userId, isActive: true })
      .select('artistId')
      .lean();
    const followedArtistIds = followedArtists.map(f => f.artistId.toString());

    // Fetch all active artists
    const artists = await Artist.find({ isActive: true })
      .populate({
        path: 'media',
        match: publicMedia(),
        select: 'title description type duration genres tags transcodingStatus',
      })
      .lean();

    // Calculate follower count for each artist and add isFollowed flag
    const artistsWithFollowers = await Promise.all(
      artists.map(async (artist) => {
        const followerCount = await UserFollowArtist.countDocuments({
          artistId: artist._id,
          isActive: true,
        });
        return {
          ...artist,
          followerCount,
          isFollowed: followedArtistIds.includes(artist._id.toString()),
        };
      })
    );

    // Sort artists: followed artists first, then others, both sorted by name
    const sortedArtists = artistsWithFollowers.sort((a, b) => {
      if (a.isFollowed && !b.isFollowed) return -1;
      if (!a.isFollowed && b.isFollowed) return 1;
      return a.name.localeCompare(b.name);
    });

    log.info(`Retrieved ${sortedArtists.length} artists`);
    return sortedArtists;
  } catch (error) {
    log.error(`Error fetching artists: ${error.message}`);
    throw error;
  }
};

const createArtist = async (userId, artistData) => {
 const user=await UserAuth.findById(userId);
 if(user?.role!=='admin')throw new Error('Administrator approval required');
 return Artist.create({name:artistData.name,bio:artistData.bio||'',profilePicture:artistData.profilePicture||'',socialLinks:artistData.socialLinks||{},genres:artistData.genres||[]});
};

const getArtistById = async (artistId, userId) => {
  const log = createRequestLogger({ userId: userId || 'anonymous', artistId });
  log.info(`Fetching artist with ID: ${artistId}`);

  try {
    const artist = await Artist.findById(artistId)
      .populate({
        path: 'media',
        match: publicMedia(),
        select: 'title description type duration genres tags transcodingStatus thumbnailUrl',
      })
      .lean();

    if (!artist || !artist.isActive) {
      throw new Error('Artist not found');
    }

    // Get follower count
    const followerCount = await UserFollowArtist.countDocuments({
      artistId,
      isActive: true,
    });

    // Check if the user follows this artist
    let isFollowed = false;
    if (userId) {
      const followRecord = await UserFollowArtist.findOne({
        userId,
        artistId,
        isActive: true,
      });
      isFollowed = !!followRecord;
    }

    const artistWithDetails = {
      ...artist,
      followerCount,
      isFollowed,
    };

    log.info(`Artist fetched: ${artist.name}`);
    return artistWithDetails;
  } catch (error) {
    log.error(`Error fetching artist: ${error.message}`);
    throw error;
  }
};

const updateArtist = async (userId, artistId, updateData) => {
  const log = createRequestLogger({ userId });
  log.info(`Updating artist with ID: ${artistId}`);

  const artist = await Artist.findById(artistId);
  if (!artist || !artist.isActive) {
    throw new Error('Artist not found');
  }

  // Only allow the artist user or admin to update
  const user = await UserAuth.findById(userId);
  if (user.role !== 'admin' && user.role !== 'artist') {
    throw new Error('Unauthorized to update artist profile');
  }

  // Check for duplicate name if name is being updated
  if (updateData.name && updateData.name !== artist.name) {
    const existingArtist = await Artist.findOne({ name: updateData.name });
    if (existingArtist) {
      throw new Error('Artist name already exists');
    }
  }

  Object.assign(artist, {
    name: updateData.name || artist.name,
    bio: updateData.bio || artist.bio,
    profilePicture: updateData.profilePicture || artist.profilePicture,
    socialLinks: updateData.socialLinks || artist.socialLinks,
    genres: updateData.genres || artist.genres,
  });

  await artist.save();
  log.info(`Artist updated: ${artist.name}`);
  return artist;
};

const deleteArtist = async (userId, artistId) => {
  const log = createRequestLogger({ userId });
  log.info(`Deleting artist with ID: ${artistId}`);

  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const artist = await Artist.findById(artistId).session(session);
    if (!artist || !artist.isActive) {
      throw new Error('Artist not found');
    }

    // Only allow the artist user or admin to delete
    const user = await UserAuth.findById(userId).session(session);
    if (user.role !== 'admin' && user.role !== 'artist') {
      throw new Error('Unauthorized to delete artist profile');
    }

    // Soft delete artist
    artist.isActive = false;
    await artist.save({ session });

    // Update associated media to inactive
    await Media.updateMany(
      { uploadedBy: userId, uploaderType: 'artist' },
      { isActive: false },
      { session }
    );

    // Revert user role to 'user' if they are the artist
    if (user.role === 'artist') {
      user.role = 'user';
      await user.save({ session });
    }

    await session.commitTransaction();
    log.info(`Artist deleted: ${artistId}`);
    return { message: 'Artist deleted successfully' };
  } catch (error) {
    await session.abortTransaction();
    log.error(`Error deleting artist: ${error.message}`);
    throw error;
  } finally {
    session.endSession();
  }
};

const followArtist = async (userId, artistId) => {
 if(!await Artist.exists({_id:artistId,isActive:true}))throw new Error('Artist not found');
 const query={userId,artistId};
 try{await UserFollowArtist.updateOne(query,{$set:{isActive:true},$setOnInsert:{followedAt:new Date()}},{upsert:true});}
 catch(e){if(e.code!==11000)throw e;await UserFollowArtist.updateOne(query,{$set:{isActive:true}});}
 return {artistId,userId,following:true};
};
const unfollowArtist = async (userId, artistId) => {
 await UserFollowArtist.updateOne({userId,artistId},{$set:{isActive:false}});
 return {artistId,following:false};
};

export default {
  getAllArtists,
  createArtist,
  getArtistById,
  updateArtist,
  deleteArtist,
  followArtist,
  unfollowArtist,
};
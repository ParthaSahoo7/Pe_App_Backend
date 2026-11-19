import 'dotenv/config';
import mongoose from 'mongoose';
import argon2 from 'argon2';
import UserAuth from '../src/models/UserAuth.js';
import UserProfile from '../src/models/UserProfile.js';
import Artist from '../src/models/Artist.js';
import Media from '../src/models/Media.js';
import UserFollowArtist from '../src/models/UserFollowArtist.js';
import ArtistApplication from '../src/models/ArtistApplication.js';

const ARTISTS_DATA = [
  {
    name: 'Luna Vega',
    email: 'luna.vega@pe.com',
    username: 'lunavega',
    genres: ['Electronic', 'Synthwave', 'Pop'],
    bio: 'Luna Vega is a synthwave producer and vocal powerhouse known for atmospheric soundscapes, neon-drenched melodies, and chart-topping digital synth anthems.',
    profilePicture: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=800&q=80',
    socialLinks: {
      spotify: 'https://open.spotify.com/artist/lunavega',
      instagram: 'https://instagram.com/lunavegamusic',
      twitter: 'https://x.com/lunavega',
      youtube: 'https://youtube.com/@lunavegamusic',
      website: 'https://lunavega.io',
    },
    isActive: true,
    tracks: [
      {
        title: 'Neon Odyssey',
        description: 'Lead synth anthem with shimmering arpeggios and driving retro-wave beats.',
        type: 'music',
        genres: ['Electronic', 'Synthwave'],
        duration: 372,
        thumbnailUrl: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?auto=format&fit=crop&w=800&q=80',
        mediaUrl: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3',
      },
      {
        title: 'Midnight Starlight',
        description: 'Atmospheric vocal synth track recorded live in Berlin.',
        type: 'music',
        genres: ['Synthwave', 'Pop'],
        duration: 425,
        thumbnailUrl: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?auto=format&fit=crop&w=800&q=80',
        mediaUrl: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-2.mp3',
      },
      {
        title: 'Future Pulse Podcast: Ep. 12',
        description: 'Deep dive into analog synthesizers, studio workflows, and future audio engineering.',
        type: 'podcast',
        genres: ['Electronic'],
        duration: 527,
        thumbnailUrl: 'https://images.unsplash.com/photo-1478737270239-2f02b77fc618?auto=format&fit=crop&w=800&q=80',
        mediaUrl: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-10.mp3',
      },
    ],
  },
  {
    name: 'Marcus Vance',
    email: 'marcus.vance@pe.com',
    username: 'marcusvance',
    genres: ['R&B', 'Soul', 'Hip-Hop'],
    bio: 'Grammy-nominated multi-instrumentalist blending contemporary neo-soul grooves, velvety vocals, and intimate acoustic songwriting.',
    profilePicture: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=800&q=80',
    socialLinks: {
      spotify: 'https://open.spotify.com/artist/marcusvance',
      instagram: 'https://instagram.com/marcusvanceofficial',
      twitter: 'https://x.com/marcusvance',
      website: 'https://marcusvance.com',
    },
    isActive: true,
    tracks: [
      {
        title: 'Golden Hour Silhouette',
        description: 'Soulful electric piano ballad featuring acoustic horn arrangements.',
        type: 'music',
        genres: ['R&B', 'Soul'],
        duration: 344,
        thumbnailUrl: 'https://images.unsplash.com/photo-1493225457124-a3eb161ffa5f?auto=format&fit=crop&w=800&q=80',
        mediaUrl: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-3.mp3',
      },
      {
        title: 'Velvet Horizon',
        description: 'Smooth neo-soul groove with lush backing harmonies.',
        type: 'music',
        genres: ['R&B'],
        duration: 302,
        thumbnailUrl: 'https://images.unsplash.com/photo-1465847899084-d164df4dedc6?auto=format&fit=crop&w=800&q=80',
        mediaUrl: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-4.mp3',
      },
    ],
  },
  {
    name: 'Aria Sol',
    email: 'aria.sol@pe.com',
    username: 'ariasol',
    genres: ['Pop', 'Indie Pop', 'Electronic'],
    bio: 'Aria Sol crafts shimmering bedroom-pop anthems with ethereal vocal layering, dreamy reverb guitars, and heartfelt confessional lyrics.',
    profilePicture: 'https://images.unsplash.com/photo-1517841905240-472988babdf9?auto=format&fit=crop&w=800&q=80',
    socialLinks: {
      spotify: 'https://open.spotify.com/artist/ariasol',
      instagram: 'https://instagram.com/ariasolmusic',
      youtube: 'https://youtube.com/@ariasol',
      website: 'https://ariasol.net',
    },
    isActive: true,
    tracks: [
      {
        title: 'Summer Haze',
        description: 'Uplifting indie pop single with sun-drenched guitar lines.',
        type: 'music',
        genres: ['Pop', 'Indie Pop'],
        duration: 353,
        thumbnailUrl: 'https://images.unsplash.com/photo-1459749411175-04bf5292ceea?auto=format&fit=crop&w=800&q=80',
        mediaUrl: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-5.mp3',
      },
      {
        title: 'Lavender Skies',
        description: 'Dream-pop ballad layered with choral synth pads.',
        type: 'music',
        genres: ['Indie Pop'],
        duration: 279,
        thumbnailUrl: 'https://images.unsplash.com/photo-1501386761578-eac5c94b800a?auto=format&fit=crop&w=800&q=80',
        mediaUrl: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-6.mp3',
      },
    ],
  },
  {
    name: 'Kairo Waves',
    email: 'kairo.waves@pe.com',
    username: 'kairowaves',
    genres: ['Lo-Fi', 'Chillhop', 'Ambient'],
    bio: 'Tokyo-meets-LA producer famous for mellow vinyl crackle, tape-saturated Rhodes keys, and relaxing beats for late-night focus sessions.',
    profilePicture: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=800&q=80',
    socialLinks: {
      spotify: 'https://open.spotify.com/artist/kairowaves',
      instagram: 'https://instagram.com/kairowaves',
      twitter: 'https://x.com/kairowaves',
      website: 'https://kairowaves.fm',
    },
    isActive: true,
    tracks: [
      {
        title: 'Rain Over Shibuya',
        description: 'Gentle rain ambience over jazzy 7th chord progressions and hip-hop boom bap beats.',
        type: 'music',
        genres: ['Lo-Fi', 'Chillhop'],
        duration: 420,
        thumbnailUrl: 'https://images.unsplash.com/photo-1518609878373-06d740f60d8b?auto=format&fit=crop&w=800&q=80',
        mediaUrl: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-7.mp3',
      },
    ],
  },
  {
    name: 'Soli Noir',
    email: 'soli.noir@pe.com',
    username: 'solinoir',
    genres: ['Hip-Hop', 'Trap', 'Drill'],
    bio: 'Underground rap sensation from Chicago bringing razor-sharp lyricism, hard-hitting 808s, and cinematic street storytelling.',
    profilePicture: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?auto=format&fit=crop&w=800&q=80',
    socialLinks: {
      spotify: 'https://open.spotify.com/artist/solinoir',
      instagram: 'https://instagram.com/solinoirofficial',
      twitter: 'https://x.com/solinoir',
      youtube: 'https://youtube.com/@solinoir',
    },
    isActive: true,
    tracks: [
      {
        title: 'Shadow Symphony',
        description: 'Heavy bass drill track with dark minor-key orchestral strings.',
        type: 'music',
        genres: ['Hip-Hop', 'Trap'],
        duration: 325,
        thumbnailUrl: 'https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?auto=format&fit=crop&w=800&q=80',
        mediaUrl: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-8.mp3',
      },
    ],
  },
  {
    name: 'Echo & The Void',
    email: null, // Platform managed / unlinked to test admin account linking feature
    genres: ['Indie Rock', 'Alternative', 'Shoegaze'],
    bio: 'A four-piece alternative rock collective delivering thunderous drum grooves, swirling guitar fuzz, and transcendent live energy.',
    profilePicture: 'https://images.unsplash.com/photo-1464375117522-1311d6a5b81f?auto=format&fit=crop&w=800&q=80',
    socialLinks: {
      spotify: 'https://open.spotify.com/artist/echoandthevoid',
      instagram: 'https://instagram.com/echoandthevoid',
      website: 'https://echoandthevoid.band',
    },
    isActive: true,
    tracks: [
      {
        title: 'Cascade of Static',
        description: 'Driving shoegaze rocker with wall-of-sound guitar textures.',
        type: 'music',
        genres: ['Indie Rock', 'Alternative'],
        duration: 389,
        thumbnailUrl: 'https://images.unsplash.com/photo-1511735111819-9a3f7709049c?auto=format&fit=crop&w=800&q=80',
        mediaUrl: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-9.mp3',
      },
    ],
  },
  {
    name: 'Nova Synth',
    email: null, // Platform managed
    genres: ['Deep House', 'Techno', 'Electronic'],
    bio: 'Berlin-based DJ and resident festival headliner known for hypnotic four-on-the-floor rhythms, driving modular basslines, and euphoric sunrise sets.',
    profilePicture: 'https://images.unsplash.com/photo-1520523839898-50712825e3a7?auto=format&fit=crop&w=800&q=80',
    socialLinks: {
      spotify: 'https://open.spotify.com/artist/novasynth',
      instagram: 'https://instagram.com/novasynth_berlin',
      youtube: 'https://youtube.com/@novasynthdj',
      website: 'https://novasynth.club',
    },
    isActive: true,
    tracks: [
      {
        title: 'Berghain Sunrise',
        description: 'Deep modular techno track that builds into an expansive melodic breakdown.',
        type: 'music',
        genres: ['Techno', 'Deep House'],
        duration: 415,
        thumbnailUrl: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?auto=format&fit=crop&w=800&q=80',
        mediaUrl: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-11.mp3',
      },
    ],
  },
  {
    name: 'Driftwood Trio',
    email: null, // Platform managed + Suspended to test admin suspension/reactivation
    genres: ['Jazz', 'Acoustic', 'Folk'],
    bio: 'Contemporary jazz trio exploring spontaneous acoustic improvisation, Scandinavian melodic folk motifs, and warm upright bass tones.',
    profilePicture: 'https://images.unsplash.com/photo-1511192336575-5a79af67a629?auto=format&fit=crop&w=800&q=80',
    socialLinks: {
      spotify: 'https://open.spotify.com/artist/driftwoodtrio',
      instagram: 'https://instagram.com/driftwoodtrio',
      website: 'https://driftwoodtrio.com',
    },
    isActive: false, // Suspended for admin filter testing
    tracks: [
      {
        title: 'Nordic Twilight',
        description: 'Improvisational piano and double bass duet recorded in Oslo.',
        type: 'music',
        genres: ['Jazz', 'Acoustic'],
        duration: 360,
        thumbnailUrl: 'https://images.unsplash.com/photo-1415201364774-f6f0bb35f28f?auto=format&fit=crop&w=800&q=80',
        mediaUrl: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-12.mp3',
      },
    ],
  },
];

const TEST_LISTENERS = [
  { email: 'listener.maya@pe.com', username: 'maya_grooves' },
  { email: 'listener.liam@pe.com', username: 'liam_vibes' },
  { email: 'listener.elena@pe.com', username: 'elena_beats' },
  { email: 'listener.sam@pe.com', username: 'sam_audiophile' },
];

async function seedArtists() {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) {
    console.error('❌ MONGODB_URI is not set in environment.');
    process.exit(1);
  }

  console.log('🔄 Connecting to MongoDB...');
  await mongoose.connect(mongoUri, { autoIndex: false });
  console.log('✅ Connected.');

  try {
    // 1. Ensure admin user exists as fallback uploader
    let adminUser = await UserAuth.findOne({ role: 'admin' });
    if (!adminUser) {
      adminUser = await UserAuth.findOne({ email: 'admin@pe.com' });
    }
    const defaultUploaderId = adminUser ? adminUser._id : new mongoose.Types.ObjectId();

    // 2. Ensure test listener users exist for follows
    console.log('🎧 Ensuring test listener users exist...');
    const listenerIds = [];
    for (const listener of TEST_LISTENERS) {
      let user = await UserAuth.findOne({ email: listener.email });
      if (!user) {
        user = new UserAuth({
          email: listener.email,
          username: listener.username,
          password: await argon2.hash('Listener@123456'),
          role: 'user',
          isEmailVerified: true,
          isDeleted: false,
          isDeactivated: false,
          isBan: false,
        });
        await user.save();
        await UserProfile.findOneAndUpdate(
          { userId: user._id },
          { $set: { role: 'user', isVerified: true, status: 'active' } },
          { upsert: true, new: true }
        );
      }
      listenerIds.push(user._id);
    }

    // Also include any existing users in DB for realistic follow variety
    const existingUsers = await UserAuth.find({ isDeleted: false, isBan: false }).limit(6);
    for (const u of existingUsers) {
      if (!listenerIds.some(id => String(id) === String(u._id))) {
        listenerIds.push(u._id);
      }
    }

    console.log(`✅ Loaded ${listenerIds.length} listeners for follow relationships.`);

    // 3. Seed Artists & Their Media
    console.log(`🎨 Seeding ${ARTISTS_DATA.length} artists...`);
    const seededArtists = [];

    for (let i = 0; i < ARTISTS_DATA.length; i++) {
      const art = ARTISTS_DATA[i];
      let ownerId = null;

      // Create or link artist UserAuth account if email is specified
      if (art.email) {
        let artistUser = await UserAuth.findOne({ email: art.email });
        if (!artistUser) {
          artistUser = new UserAuth({
            email: art.email,
            username: art.username,
            password: await argon2.hash('Artist@123456'),
            role: 'artist',
            isEmailVerified: true,
            isDeleted: false,
            isDeactivated: false,
            isBan: false,
          });
          await artistUser.save();
        } else {
          artistUser.role = 'artist';
          await artistUser.save();
        }

        await UserProfile.findOneAndUpdate(
          { userId: artistUser._id },
          {
            $set: {
              role: 'artist',
              isVerified: true,
              status: 'active',
              avatarUrl: art.profilePicture,
              bio: art.bio,
            },
          },
          { upsert: true, new: true }
        );

        ownerId = artistUser._id;
      }

      // Find or create the Artist profile
      let artistDoc = await Artist.findOne({ name: art.name });
      if (!artistDoc) {
        artistDoc = new Artist({
          name: art.name,
          bio: art.bio,
          profilePicture: art.profilePicture,
          genres: art.genres,
          socialLinks: art.socialLinks,
          isActive: art.isActive,
          ownerId: ownerId || undefined,
        });
      } else {
        artistDoc.bio = art.bio;
        artistDoc.profilePicture = art.profilePicture;
        artistDoc.genres = art.genres;
        artistDoc.socialLinks = art.socialLinks;
        artistDoc.isActive = art.isActive;
        if (ownerId) artistDoc.ownerId = ownerId;
      }

      await artistDoc.save();

      // Seed / link tracks for this artist
      const uploaderId = ownerId || defaultUploaderId;
      const mediaIds = [];

      for (const track of art.tracks) {
        let mediaDoc = await Media.findOne({ title: track.title });
        if (!mediaDoc) {
          mediaDoc = new Media({
            title: track.title,
            description: track.description,
            type: track.type,
            thumbnailUrl: track.thumbnailUrl,
            mediaUrl: track.mediaUrl,
            downloadMimeType: track.type === 'movie' ? 'video/mp4' : 'audio/mpeg',
            duration: track.duration,
            genres: track.genres,
            tags: [art.name, ...track.genres],
            uploadedBy: uploaderId,
            uploaderType: ownerId ? 'artist' : 'admin',
            isPublished: true,
            isActive: true,
            visibility: 'public',
            reviewStatus: 'approved',
            transcodingStatus: 'completed',
            isPremium: false,
            releaseDate: new Date(),
          });
          await mediaDoc.save();
        } else {
          mediaDoc.genres = track.genres;
          mediaDoc.thumbnailUrl = track.thumbnailUrl;
          mediaDoc.mediaUrl = track.mediaUrl;
          mediaDoc.downloadMimeType = track.type === 'movie' ? 'video/mp4' : 'audio/mpeg';
          mediaDoc.duration = track.duration;
          mediaDoc.type = track.type;
          mediaDoc.isPublished = true;
          mediaDoc.isActive = true;
          mediaDoc.visibility = 'public';
          mediaDoc.reviewStatus = 'approved';
          mediaDoc.transcodingStatus = 'completed';
          mediaDoc.isPremium = false;
          await mediaDoc.save();
        }
        mediaIds.push(mediaDoc._id);
      }

      artistDoc.media = mediaIds;
      await artistDoc.save();
      seededArtists.push(artistDoc);
      console.log(`  ✨ [${i + 1}/${ARTISTS_DATA.length}] ${art.name} (${art.genres.join(', ')}) - ${mediaIds.length} tracks`);
    }

    // 4. Seed UserFollowArtist records for realistic follower metrics
    console.log('❤️  Seeding follower relationships...');
    let totalFollows = 0;
    for (let i = 0; i < seededArtists.length; i++) {
      const artist = seededArtists[i];
      // Vary followers per artist: Luna Vega gets most, others get proportional
      const followCount = Math.max(1, Math.min(listenerIds.length, seededArtists.length - i + 1));
      const chosenListeners = listenerIds.slice(0, followCount);

      for (const listenerId of chosenListeners) {
        await UserFollowArtist.findOneAndUpdate(
          { userId: listenerId, artistId: artist._id },
          { $set: { isActive: true, followedAt: new Date(Date.now() - Math.floor(Math.random() * 30) * 86400000) } },
          { upsert: true, new: true }
        );
        totalFollows++;
      }
    }
    console.log(`✅ Seeded ${totalFollows} follower records.`);

    // 5. Seed Artist Applications for the Admin Portal
    console.log('📝 Seeding test artist applications...');
    const applicationSeeds = [
      {
        email: 'applicant.zane@pe.com',
        username: 'zanefrost',
        stageName: 'Zane Frost',
        bio: 'Electronic dance producer from Toronto with 5 self-released synthwave singles and 100K+ cumulative streams. Looking to distribute debut EP exclusively on PE.',
        portfolioUrl: 'https://soundcloud.com/zanefrost-official',
        rightsConfirmed: true,
        status: 'pending',
      },
      {
        email: 'applicant.mira@pe.com',
        username: 'miraceleste',
        stageName: 'Mira Celeste',
        bio: 'Harpist and indie folk vocalist creating cinematic acoustic landscapes. Winner of the 2025 Regional Folk Emerging Artist Grant.',
        portfolioUrl: 'https://youtube.com/@miracelestemusic',
        rightsConfirmed: true,
        status: 'pending',
      },
      {
        email: 'applicant.vortex@pe.com',
        username: 'vortex9',
        stageName: 'Vortex 9',
        bio: 'Cyberpunk modular synth project specializing in dark cinematic scores and club-ready industrial electro.',
        portfolioUrl: 'https://vortex9.audio/presskit',
        rightsConfirmed: true,
        status: 'changes_requested',
        reviewNote: 'Please provide high-resolution lossless audio master links and verify copyright clearance on sampled speech clips.',
        reviewedAt: new Date(Date.now() - 3 * 86400000),
      },
      {
        email: 'applicant.bot@pe.com',
        username: 'soundbot',
        stageName: 'SoundBot Loop Factory',
        bio: 'Automated generative AI music loops and ambient textures produced continuously.',
        portfolioUrl: 'https://example.com/soundbot',
        rightsConfirmed: false,
        status: 'rejected',
        reviewNote: 'Does not meet the platform criteria for original human artistry, copyright ownership, and master licensing standards.',
        reviewedAt: new Date(Date.now() - 7 * 86400000),
      },
    ];

    let appCount = 0;
    for (const app of applicationSeeds) {
      let appUser = await UserAuth.findOne({ email: app.email });
      if (!appUser) {
        appUser = new UserAuth({
          email: app.email,
          username: app.username,
          password: await argon2.hash('Applicant@123456'),
          role: 'user',
          isEmailVerified: true,
          isDeleted: false,
          isDeactivated: false,
          isBan: false,
        });
        await appUser.save();
      }

      await ArtistApplication.findOneAndUpdate(
        { userId: appUser._id },
        {
          $set: {
            stageName: app.stageName,
            bio: app.bio,
            portfolioUrl: app.portfolioUrl,
            rightsConfirmed: app.rightsConfirmed,
            status: app.status,
            reviewNote: app.reviewNote || '',
            reviewedBy: app.status !== 'pending' ? defaultUploaderId : undefined,
            reviewedAt: app.reviewedAt || undefined,
          },
        },
        { upsert: true, new: true }
      );
      appCount++;
    }
    console.log(`✅ Seeded ${appCount} artist applications.`);

    console.log('\n=============================================');
    console.log('🎉 ARTIST SEEDING COMPLETED SUCCESSFULLY!');
    console.log(`   Artists:      ${seededArtists.length}`);
    console.log(`   Follows:      ${totalFollows}`);
    console.log(`   Applications: ${appCount}`);
    console.log('=============================================\n');

    process.exit(0);
  } catch (error) {
    console.error('❌ Error during seeding:', error);
    process.exit(1);
  }
}

seedArtists();

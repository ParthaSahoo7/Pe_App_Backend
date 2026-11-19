import mongoose from 'mongoose';
import dotenv from 'dotenv';
import Product from '../src/models/Products.js';
import Artist from '../src/models/Artist.js';

dotenv.config();

const PRODUCTS_SEED = [
  {
    name: 'Neon Odyssey Retro Tour Hoodie',
    description: 'Heavyweight 450 GSM fleece hoodie featuring the iconic Neon Odyssey synth-grid emblem on the back and embroidered chest monogram. Ribbed cuffs, pouch pocket, and custom drawstrings.',
    price: 64.99,
    compareAtPrice: 79.99,
    category: 'Apparel',
    stock: 120,
    sizes: ['S', 'M', 'L', 'XL', '2XL'],
    colors: ['Jet Black', 'Retro Purple'],
    sizeGuide: 'Unisex relaxed fit. Size up for an oversized streetwear look. S (36"), M (40"), L (44"), XL (48"), 2XL (52").',
    images: [
      'https://images.unsplash.com/photo-1556905055-8f358a7a47b2?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1578587018452-892bacefd3f2?auto=format&fit=crop&w=800&q=80',
    ],
    artistName: 'Neon Odyssey',
    isFeatured: true,
    rating: 4.9,
    reviewsCount: 38,
  },
  {
    name: 'Aria Vance "Celestial Glow" Vintage Wash Tee',
    description: 'Ultra-soft 100% combed ring-spun organic cotton vintage tee with high-density distressed silkscreen celestial artwork. Pre-shrunk and garment-dyed for a lived-in feel.',
    price: 34.99,
    compareAtPrice: 42.00,
    category: 'Apparel',
    stock: 180,
    sizes: ['XS', 'S', 'M', 'L', 'XL'],
    colors: ['Washed Charcoal', 'Vintage Cream'],
    sizeGuide: 'Standard retail fit. Chest width: S (38"), M (41"), L (44"), XL (47").',
    images: [
      'https://images.unsplash.com/photo-1521572267360-ee0c2909d518?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1503342217505-b0a15ec3261c?auto=format&fit=crop&w=800&q=80',
    ],
    artistName: 'Aria Vance',
    isFeatured: true,
    rating: 5.0,
    reviewsCount: 64,
  },
  {
    name: 'Aria Vance - "Celestial Frequency" Limited Colored Vinyl (2xLP)',
    description: 'Deluxe double 180g heavyweight audiophile vinyl pressed on translucent galaxy lavender marble. Features a heavyweight foil-stamped gatefold sleeve, 16-page lyric art booklet, and custom inner sleeves.',
    price: 38.50,
    compareAtPrice: 45.00,
    category: 'Vinyl',
    stock: 95,
    sizes: ['12" 2xLP 180g'],
    colors: ['Galaxy Lavender Marble'],
    sizeGuide: '33 1/3 RPM Audiophile Pressing with Mastered-for-Vinyl dynamic range.',
    images: [
      'https://images.unsplash.com/photo-1539185441755-769473a23570?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1603048588665-791ca8aea617?auto=format&fit=crop&w=800&q=80',
    ],
    artistName: 'Aria Vance',
    isFeatured: true,
    rating: 5.0,
    reviewsCount: 92,
  },
  {
    name: 'Echo Horizon World Tour Long-Sleeve Shirt',
    description: 'Classic heavyweight mock-neck long sleeve with Echo Horizon tour dates running along both sleeves and front embroidered mountain pulse emblem.',
    price: 44.00,
    compareAtPrice: 50.00,
    category: 'Apparel',
    stock: 85,
    sizes: ['S', 'M', 'L', 'XL'],
    colors: ['Forest Pine', 'Off-White'],
    sizeGuide: 'True to size standard fit. Pre-shrunk cotton jersey.',
    images: [
      'https://images.unsplash.com/photo-1618354691373-d851c5c3a990?auto=format&fit=crop&w=800&q=80',
    ],
    artistName: 'Echo Horizon',
    isFeatured: false,
    rating: 4.8,
    reviewsCount: 22,
  },
  {
    name: 'Luna Eclipse Cyberpunk Oversized Bomber Jacket',
    description: 'Tactical weather-resistant flight satin bomber jacket with custom neon zipper pulls, hidden interior pockets for festival gear, and reflective holographic back typography.',
    price: 119.00,
    compareAtPrice: 145.00,
    category: 'Apparel',
    stock: 40,
    sizes: ['S', 'M', 'L', 'XL'],
    colors: ['Cyber Black', 'Metallic Silver'],
    sizeGuide: 'Boxy streetwear cut with drop shoulders. Model is 6\'1" wearing size L.',
    images: [
      'https://images.unsplash.com/photo-1544441893-675973e31985?auto=format&fit=crop&w=800&q=80',
    ],
    artistName: 'Luna Eclipse',
    isFeatured: true,
    rating: 4.9,
    reviewsCount: 19,
  },
  {
    name: 'Echo Horizon - "Starlight Echoes" Gatefold Vinyl Album',
    description: 'First pressing on translucent cyan ice vinyl. Mastered at Abbey Road Studios specifically for analog playback. Includes exclusive acoustic bonus track digital download code.',
    price: 32.00,
    compareAtPrice: 36.00,
    category: 'Vinyl',
    stock: 140,
    sizes: ['12" Single LP 180g'],
    colors: ['Cyan Ice Translucent'],
    sizeGuide: 'Standard 12-inch 33 RPM LP with anti-static polylined inner sleeve.',
    images: [
      'https://images.unsplash.com/photo-1539185441755-769473a23570?auto=format&fit=crop&w=800&q=80',
    ],
    artistName: 'Echo Horizon',
    isFeatured: false,
    rating: 4.8,
    reviewsCount: 45,
  },
  {
    name: 'Velvet Mirage Signature Embroidered Dad Cap',
    description: 'Low-profile unstructured six-panel dad cap made from 100% bio-washed chino twill. Curved bill with antique brass tri-glide buckle strap.',
    price: 28.00,
    compareAtPrice: 32.00,
    category: 'Accessories',
    stock: 110,
    sizes: ['One Size Fits All (Adjustable)'],
    colors: ['Earthy Tan', 'Midnight Navy'],
    sizeGuide: 'Adjustable buckle fits head circumferences from 20.5" to 24.5".',
    images: [
      'https://images.unsplash.com/photo-1588850561407-ed78c282e89b?auto=format&fit=crop&w=800&q=80',
    ],
    artistName: 'Velvet Mirage',
    isFeatured: false,
    rating: 4.7,
    reviewsCount: 29,
  },
  {
    name: 'Quantum Sound High-Definition Studio Headphone Case',
    description: 'Shockproof hard-shell EVA case lined with plush velvet interior, custom molded compartments for cables, 1/4" adapters, and digital audio players.',
    price: 24.99,
    compareAtPrice: 29.99,
    category: 'Accessories',
    stock: 75,
    sizes: ['Universal Over-Ear Size'],
    colors: ['Carbon Black'],
    sizeGuide: 'Compatible with Sony WH-1000XM, Sennheiser, Audio-Technica, and Bose over-ear headphones.',
    images: [
      'https://images.unsplash.com/photo-1546435770-a3e426bf472b?auto=format&fit=crop&w=800&q=80',
    ],
    artistName: 'Quantum Sound',
    isFeatured: false,
    rating: 4.8,
    reviewsCount: 17,
  },
  {
    name: 'Solar Shift Holographic Tour Poster (Limited Edition 500)',
    description: '18 x 24 inch collector screenprint on rainbow holographic foil cardstock (300 GSM). Hand-numbered and embossed with official PE Entertainment holographic seal.',
    price: 22.00,
    compareAtPrice: 28.00,
    category: 'Accessories',
    stock: 160,
    sizes: ['18" x 24"'],
    colors: ['Holographic Rainbow Foil'],
    sizeGuide: 'Standard frame size 18x24 inches. Ships rolled in heavy-duty triangular craft tube.',
    images: [
      'https://images.unsplash.com/photo-1563245372-f21724e3856d?auto=format&fit=crop&w=800&q=80',
    ],
    artistName: 'Solar Shift',
    isFeatured: false,
    rating: 5.0,
    reviewsCount: 51,
  },
  {
    name: 'MusicApp Official Double-Wall Insulated Tour Tumbler (32oz)',
    description: 'Pro-grade 18/8 stainless steel thermal tumbler keeps drinks ice-cold for 24 hours or piping hot for 12 hours. Features leak-proof flip straw lid and durable powder-coat finish.',
    price: 29.99,
    compareAtPrice: 35.00,
    category: 'Merchandise',
    stock: 200,
    sizes: ['32 oz / 950 ml'],
    colors: ['Matte Black', 'Brushed Steel'],
    sizeGuide: 'Cup holder compatible base. Dishwasher safe lid; hand wash tumbler body.',
    images: [
      'https://images.unsplash.com/photo-1517256064527-09c73fc73e38?auto=format&fit=crop&w=800&q=80',
    ],
    artistName: null,
    isFeatured: true,
    rating: 4.9,
    reviewsCount: 88,
  },
];

async function seedMerchandise() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI is required.');
    process.exit(1);
  }

  await mongoose.connect(uri);
  console.log('Connected to MongoDB for merchandise seeding.');

  const artists = await Artist.find({}).lean();
  const artistMap = new Map();
  for (const a of artists) {
    artistMap.set(a.name.toLowerCase().trim(), a._id);
  }
  console.log(`Loaded ${artists.length} artists from database.`);

  let createdCount = 0;
  let updatedCount = 0;

  for (const item of PRODUCTS_SEED) {
    let artistId = null;
    if (item.artistName) {
      artistId = artistMap.get(item.artistName.toLowerCase().trim()) || null;
    }

    const payload = {
      name: item.name,
      description: item.description,
      price: item.price,
      compareAtPrice: item.compareAtPrice,
      category: item.category,
      stock: item.stock,
      sizes: item.sizes,
      colors: item.colors,
      sizeGuide: item.sizeGuide,
      images: item.images,
      artist: artistId,
      isFeatured: Boolean(item.isFeatured),
      isActive: true,
      rating: item.rating,
      reviewsCount: item.reviewsCount,
    };

    const existing = await Product.findOne({ name: item.name });
    if (existing) {
      await Product.updateOne({ _id: existing._id }, { $set: payload });
      updatedCount++;
    } else {
      await Product.create(payload);
      createdCount++;
    }
  }

  const total = await Product.countDocuments();
  console.log(`✅ Merchandise seeding complete! Created: ${createdCount}, Updated: ${updatedCount}, Total Products: ${total}`);
  await mongoose.disconnect();
}

seedMerchandise().catch(err => {
  console.error('Failed to seed merchandise:', err);
  process.exit(1);
});

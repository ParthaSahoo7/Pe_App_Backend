import ArtistApplication from '../src/models/ArtistApplication.js';
import Artist from '../src/models/Artist.js';
import UserFollowArtist from '../src/models/UserFollowArtist.js';
import PushDevice from '../src/models/PushDevice.js';
import PushDelivery from '../src/models/PushDelivery.js';
import ExperiencePreferences from '../src/models/ExperiencePreferences.js';
import ProductWishlist from '../src/models/ProductWishlist.js';
import Media from '../src/models/Media.js';
import Product from '../src/models/Products.js';
import Playlist from '../src/models/Playlist.js';
import Favourite from '../src/models/Favourite.js';
import WatchLater from '../src/models/WatchLater.js';
import User from '../src/models/UserAuth.js';
import Payment from '../src/models/Payment.js';
import ResetGrant from '../src/models/ResetGrant.js';
import 'dotenv/config';
import mongoose from 'mongoose';
import Cart from '../src/models/Cart.js';
import Subscriptions from '../src/models/UserSubscription.js';
import Purchase from '../src/models/StorePurchase.js';
import Order from '../src/models/Order.js';
import Webhook from '../src/models/WebhookEvent.js';
import Progress from '../src/models/PlaybackProgress.js';
const apply=process.argv.includes('--apply');
try {
 await mongoose.connect(process.env.MONGODB_URI,{autoIndex:false});
 const duplicates=await Cart.aggregate([{$group:{_id:'$user',count:{$sum:1}}},{$match:{count:{$gt:1}}},{$limit:1}]);
 if(duplicates.length)throw new Error('Duplicate carts exist. Review and merge them before applying indexes.');
 const indexes=await Subscriptions.collection.indexes();
 const legacy=indexes.filter(i=>i.unique&&i.key.userId===1&&i.key.status===1);
 console.log(JSON.stringify({mode:apply?'apply':'dry-run',legacySubscriptionIndexes:legacy.map(i=>i.name),models:[ArtistApplication,Artist,UserFollowArtist,Cart,Subscriptions,Purchase,Order,Webhook,Progress,User,Payment,ResetGrant,ExperiencePreferences,ProductWishlist,PushDevice,PushDelivery,Media,Product,Playlist,Favourite,WatchLater].map(m=>m.modelName)}));
 if(apply){
  for(const index of legacy)await Subscriptions.collection.dropIndex(index.name);
  const cartIndexes=await Cart.collection.indexes();for(const index of cartIndexes)if(index.key.user===1&&!index.unique&&Object.keys(index.key).length===1)await Cart.collection.dropIndex(index.name);
  const paymentIndexes=await Payment.collection.indexes();for(const index of paymentIndexes)if(index.key.stripePaymentIntentId===1&&!index.unique&&Object.keys(index.key).length===1)await Payment.collection.dropIndex(index.name);
  for(const model of [ArtistApplication,Artist,UserFollowArtist,Cart,Subscriptions,Purchase,Order,Webhook,Progress,User,Payment,ResetGrant,ExperiencePreferences,ProductWishlist,PushDevice,PushDelivery,Media,Product,Playlist,Favourite,WatchLater])await model.createIndexes();
 }
}finally{await mongoose.disconnect();}

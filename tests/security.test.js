import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import User from '../src/models/UserAuth.js';
import ResetToken from '../src/models/PasswordResetToken.js';
import ResetGrant from '../src/models/ResetGrant.js';
import Order from '../src/models/Order.js';
import Media from '../src/models/Media.js';
import { requestReset, verifyReset, completeReset } from '../src/modules/auth/passwordResetService.js';
import { mediaAccess, entitlementFromSubscriptions } from '../src/domain/entitlements.js';
import { orderLines } from '../src/domain/commerce.js';
let mongo,app,user,other,token;
before(async()=>{
 process.env.NODE_ENV='test';process.env.JWT_SECRET_KEY='isolated-test-secret-with-at-least-32-characters';
 process.env.AWS_REGION='us-east-1'; process.env.AWS_EC2_METADATA_DISABLED='true';
 mongo=await MongoMemoryReplSet.create({replSet:{count:1},binary:{version:'7.0.14'}});
 await mongoose.connect(mongo.getUri());
 app=(await import('../src/app.js')).default;
 user=await User.create({username:'one',email:'one@example.test',password:'safe-password',isEmailVerified:true});
 other=await User.create({username:'two',email:'two@example.test',password:'safe-password',isEmailVerified:true});
 token=jwt.sign({userId:user.id,tokenVersion:0},process.env.JWT_SECRET_KEY);
});
after(async()=>{await mongoose.disconnect();if(mongo)await mongo.stop();});
test('reset rejects direct requests, wrong account, replay and revokes prior sessions',async()=>{
 await request(app).post('/api/v1/auth/reset-password').send({email:user.email,newPassword:'attacker-password'}).expect(400);
 let otp;await requestReset(user.email,async(_,code)=>{otp=code;});
 assert.notEqual((await ResetToken.findOne({userId:user.id})).token,otp);
 await assert.rejects(verifyReset(user.email,'000000'));
 const {resetToken}=await verifyReset(user.email,otp);
 await assert.rejects(verifyReset(user.email,otp));
 await assert.rejects(completeReset(other.email,resetToken,'changed-password'));
 await completeReset(user.email,resetToken,'changed-password');
 await assert.rejects(completeReset(user.email,resetToken,'changed-again'));
 assert.equal(await (await User.findById(user.id)).matchPassword('changed-password'),true);
 await request(app).get('/api/v1/auth/me').set('Authorization',`Bearer ${token}`).expect(401);
 token=jwt.sign({userId:user.id,tokenVersion:1},process.env.JWT_SECRET_KEY);
});
test('OTP attempts are bounded and expired grants denied',async()=>{
 let otp;await requestReset(user.email,async(_,code)=>{otp=code;});
 for(let i=0;i<5;i++)await assert.rejects(verifyReset(user.email,'000000'));
 await assert.rejects(verifyReset(user.email,otp));
 await requestReset(user.email,async(_,code)=>{otp=code;});
 const grant=await verifyReset(user.email,otp);
 await ResetGrant.updateMany({userId:user.id},{$set:{expiresAt:new Date(0)}});
 await assert.rejects(completeReset(user.email,grant.resetToken,'changed-password'));
});
test('ordinary users cannot mutate products or read another order',async()=>{
 await request(app).post('/api/v1/store/create-product').set('Authorization',`Bearer ${token}`).send({name:'bad',price:1,description:'bad',category:'bad'}).expect(403);
 const order=await Order.create({user:other._id,checkoutKey:'other-checkout-key',items:[],totalAmount:10,addressSnapshot:{}});
 await request(app).get(`/api/v1/store/order/${order.id}`).set('Authorization',`Bearer ${token}`).expect(404);
});
test('private media never appears in catalog/detail and premium grants fail closed',async()=>{
 const privateMedia=await Media.create({title:'private',type:'music',uploadedBy:user._id,uploaderType:'admin'});
 const premium=await Media.create({title:'premium',type:'music',uploadedBy:user._id,uploaderType:'admin',isActive:true,reviewStatus:'approved',isPublished:true,visibility:'public',transcodingStatus:'completed',isPremium:true});
 const list=await request(app).get('/api/v1/media/all').set('Authorization',`Bearer ${token}`).expect(200);
 assert.equal(list.body.data.some(x=>x._id===privateMedia.id),false);
 const denied=await request(app).post('/api/v1/playback-sessions').set('Authorization',`Bearer ${token}`).send({mediaId:premium.id}).expect(403);
 assert.equal(denied.body.code,'SUBSCRIPTION_REQUIRED');
});
test('expired and incomplete subscriptions do not grant capabilities',()=>{
 const plan={isActive:true,price:5,capabilities:{musicStream:true,audioDownload:true}};
 const entitlement=entitlementFromSubscriptions([{status:'active',paymentStatus:'completed',subscriptionId:plan,endDate:new Date(0)}]);
 assert.equal(entitlement.capabilities.musicStream,false);
 assert.equal(mediaAccess({isActive:true,reviewStatus:'approved',isPublished:true,visibility:'public',transcodingStatus:'completed',isPremium:true,type:'music'},entitlement),'SUBSCRIPTION_REQUIRED');
});
test('commerce rejects negative quantities and snapshots server prices',()=>{
 const product={_id:'p',name:'shirt',price:19.99,stock:2};
 assert.throws(()=>orderLines([{product,quantity:-1}]));
 assert.throws(()=>orderLines([{product,quantity:3}]));
 assert.deepEqual(orderLines([{product,quantity:2}]),[{product:'p',title:'shirt',quantity:2,unitPriceCents:1999}]);
});

test('native subscription plans validate without a Stripe price', async()=>{
 const {default:Subscription}=await import('../src/models/Subscription.js');
 const plan=new Subscription({name:'Premium',price:9.99,description:'Music',durationMonths:1,appleProductId:'test.music.monthly',googleProductId:'test-music-monthly'});
 await plan.validate();
});
test('ingest uses audio-only outputs for music and progressive MP4 for offline',async()=>{
 const {mediaJobSettings}=await import('../src/modules/media/ingestService.js');
 const music=mediaJobSettings({_id:'id',type:'music',s3KeyOriginal:'original.wav'},'test-bucket');
 for(const group of music.OutputGroups)for(const output of group.Outputs)assert.equal(output.VideoDescription,undefined);
 assert.equal(music.OutputGroups[1].Outputs[0].ContainerSettings.Mp4Settings.MoovPlacement,'PROGRESSIVE_DOWNLOAD');
 const movie=mediaJobSettings({_id:'id',type:'movie',s3KeyOriginal:'original.mov'},'test-bucket');
 const groups=movie.OutputGroups.filter(g=>g.Name.startsWith('Streaming'));
 assert.deepEqual(groups.map(g=>g.Outputs.map(o=>o.VideoDescription.Height)),[[480],[480,720],[480,720,1080]]);
 assert.equal(new Set(groups.map(g=>g.OutputGroupSettings.HlsGroupSettings.Destination)).size,3);
});
test('email challenges cannot be replayed and have a five-attempt limit',async()=>{
 const{default:EmailToken}=await import('../src/models/EmailVerificationToken.js');const{hashSecret}=await import('../src/utils/security.js');
 const pending=await User.create({username:'pending',email:'pending@example.test',password:'safe-password'});
 await EmailToken.create({userId:pending.id,token:hashSecret('123456'),expiresAt:new Date(Date.now()+60000),attempts:0});
 for(let i=0;i<5;i++)await request(app).post('/api/v1/auth/verify-email').send({userId:pending.id,otp:'999999'}).expect(400);
 await request(app).post('/api/v1/auth/verify-email').send({userId:pending.id,otp:'123456'}).expect(400);
 await EmailToken.updateOne({userId:pending.id},{$set:{attempts:0}});
 await request(app).post('/api/v1/auth/verify-email').send({userId:pending.id,otp:'123456'}).expect(200);
 await request(app).post('/api/v1/auth/verify-email').send({userId:pending.id,otp:'123456'}).expect(400);
});
test('admin writes reject users and record authorized changes atomically',async()=>{
 await request(app).get('/api/v1/admin/media').set('Authorization',`Bearer ${token}`).expect(403);
 const admin=await User.create({username:'admin-test',email:'admin@example.test',password:'safe-password',isEmailVerified:true,role:'admin'});
 const adminToken=jwt.sign({userId:admin.id,tokenVersion:0},process.env.JWT_SECRET_KEY);
 const media=await Media.create({title:'Draft',type:'music',uploadedBy:admin.id,uploaderType:'admin',transcodingStatus:'processing'});
 await request(app).patch(`/api/v1/admin/media/${media.id}`).set('Authorization',`Bearer ${adminToken}`).send({reviewStatus:'approved',isPublished:true}).expect(409);
 await request(app).patch(`/api/v1/admin/media/${media.id}`).set('Authorization',`Bearer ${adminToken}`).send({lyrics:{lines:[{time:10,text:'later'},{time:1,text:'earlier'}]}}).expect(400);
 await request(app).patch(`/api/v1/admin/media/${media.id}`).set('Authorization',`Bearer ${adminToken}`).send({title:'Updated'}).expect(200);
 const{default:Audit}=await import('../src/models/AuditEvent.js');assert.equal(await Audit.countDocuments({target:media.id}),1);
});

test('Stripe raw webhook deduplicates payment confirmation and retries missing payments',async()=>{
 const{default:Stripe}=await import('stripe');const{default:Payment}=await import('../src/models/Payment.js');const{default:Webhook}=await import('../src/models/WebhookEvent.js');
 process.env.STRIPE_SECRET_KEY='sk_test_isolated';process.env.STRIPE_WEBHOOK_SECRET='whsec_isolated';
 const stripe=new Stripe(process.env.STRIPE_SECRET_KEY);
 const order=await Order.create({user:user.id,checkoutKey:'webhook-test-order',items:[],totalAmount:12,currency:'usd',addressSnapshot:{},reservationExpiresAt:new Date(Date.now()+60000)});
 await Payment.create({userId:user.id,orderId:order.id,type:'merchandise',amount:12,currency:'usd',paymentMethod:'automatic',status:'pending',stripePaymentIntentId:'pi_isolated'});
 const event={id:'evt_isolated',type:'payment_intent.succeeded',data:{object:{id:'pi_isolated',amount_received:1200,currency:'usd'}}};
 const send=e=>{const payload=JSON.stringify(e);return request(app).post('/api/v1/payment/webhook').set('Content-Type','application/json').set('Stripe-Signature',stripe.webhooks.generateTestHeaderString({payload,secret:process.env.STRIPE_WEBHOOK_SECRET})).send(payload);};
 await send(event).expect(200);await send(event).expect(200);
 assert.equal((await Order.findById(order.id)).status,'paid');assert.equal(await Webhook.countDocuments({eventId:event.id}),1);
 await send({...event,id:'evt_race',data:{object:{...event.data.object,id:'pi_not_yet_saved'}}}).expect(503);
 assert.equal(await Webhook.countDocuments({eventId:'evt_race'}),0);
 await request(app).post('/api/v1/payment/webhook').set('Content-Type','application/json').set('Stripe-Signature','invalid').send(JSON.stringify(event)).expect(400);
});

test('catalog sanitizer withholds source keys while allowing an authorized multipart upload ID',async()=>{
 const{sanitizeCatalog}=await import('../src/middlewares/catalogProjection.js');
 const value={data:{uploadId:'multipart',s3KeyOriginal:'private-source',password:'secret',items:[{streamUrl:'private-url',title:'Public title'}]}};
 assert.deepEqual(sanitizeCatalog(value),{data:{items:[{title:'Public title'}]}});
 assert.deepEqual(sanitizeCatalog(value,true),{data:{uploadId:'multipart',items:[{title:'Public title'}]}});
});

test('OAuth account lookup rejects unverified provider emails',async()=>{
 const{default:auth}=await import('../src/modules/auth/authServices.js');
 await assert.rejects(auth.googleAuth({email:user.email,email_verified:false}),/verified Google email/);
 await assert.rejects(auth.appleAuth({email:user.email,email_verified:false}),/verified Apple email/);
});

test('unified search filters unavailable media, escapes queries and paginates across merchandise',async()=>{
 const {default:Product}=await import('../src/models/Products.js');
 const common={type:'movie',uploadedBy:user.id,uploaderType:'admin',isActive:true,reviewStatus:'approved',isPublished:true,visibility:'public',transcodingStatus:'completed'};
 const visible=await Media.create({...common,title:'Discovery [fixture]'});
 await Media.create({...common,title:'Discovery hidden',availableFrom:new Date(Date.now()+3600000)});
 await Media.create({...common,title:'Discovery expired',availableUntil:new Date(0)});
 await Media.create({...common,title:'Discovery private',visibility:'private'});
 await Product.create({name:'Discovery shirt',description:'Test',price:10,stock:2,category:'shirt'});
 const get=url=>request(app).get(url).set('Authorization',`Bearer ${token}`);
 const result=await get('/api/v1/experience/search?q=Discovery').expect(200);
 assert.equal(result.body.data.items.length,2);assert.deepEqual(new Set(result.body.data.items.map(x=>x.kind)),new Set(['media','product']));
 const literal=await get('/api/v1/experience/search?q=%5Bfixture%5D').expect(200);assert.equal(literal.body.data.items[0]._id,visible.id);
 await Product.insertMany(Array.from({length:23},(_,i)=>({name:`Paging fixture ${i}`,description:'Test',price:1,stock:1,category:'test'})));
 const a=(await get('/api/v1/experience/search?q=Paging&type=product&page=1').expect(200)).body.data;
 const b=(await get('/api/v1/experience/search?q=Paging&type=product&page=2').expect(200)).body.data;
 assert.equal(a.items.length,20);assert.equal(a.hasMore,true);assert.equal(b.items.length,3);assert.equal(b.hasMore,false);
 assert.equal(new Set([...a.items,...b.items].map(x=>x._id)).size,23);
});

test('wishlist and saved flags are idempotent and isolated by account',async()=>{
 const {default:Product}=await import('../src/models/Products.js');
 const product=await Product.create({name:'Wishlist fixture',description:'Test',price:1,stock:1,category:'test'});
 const call=(method,url,auth=token)=>request(app)[method](url).set('Authorization',`Bearer ${auth}`);
 const otherToken=jwt.sign({userId:other.id,tokenVersion:0},process.env.JWT_SECRET_KEY);
 await call('put',`/api/v1/experience/wishlist/${product.id}`).expect(200);
 await call('put',`/api/v1/experience/wishlist/${product.id}`).expect(200);
 assert.equal((await call('get','/api/v1/experience/wishlist').expect(200)).body.data.length,1);
 assert.equal((await call('get','/api/v1/experience/wishlist',otherToken).expect(200)).body.data.length,0);
 await call('delete',`/api/v1/experience/wishlist/${product.id}`,otherToken).expect(200);
 assert.equal((await call('get',`/api/v1/experience/wishlist/${product.id}`).expect(200)).body.data.saved,true);
 await Product.updateOne({_id:product.id},{$set:{isActive:false}});
 assert.equal((await call('get','/api/v1/experience/wishlist').expect(200)).body.data.length,0);
 await call('put',`/api/v1/experience/wishlist/${product.id}`).expect(404);
 const media=await Media.findOne({title:'Discovery [fixture]'});
 await call('post','/api/v1/media-library/favourites').send({mediaId:media.id}).expect(200);
 await call('post','/api/v1/media-library/watch-later').send({mediaId:media.id}).expect(200);
 assert.deepEqual((await call('get',`/api/v1/experience/saved/${media.id}`).expect(200)).body.data,{favorite:true,watchLater:true});
 assert.deepEqual((await call('get',`/api/v1/experience/saved/${media.id}`,otherToken).expect(200)).body.data,{favorite:false,watchLater:false});
});

test('history preferences prevent new progress, clearing is account scoped, recommendations respect opt out',async()=>{
 const {default:Progress}=await import('../src/models/PlaybackProgress.js');
 const media=await Media.findOne({title:'Discovery [fixture]'});
 const call=(method,url)=>request(app)[method](url).set('Authorization',`Bearer ${token}`);
 await call('patch','/api/v1/experience/preferences').send({saveHistory:'false'}).expect(400);
 await call('post','/api/v1/playback-progress').send({mediaId:media.id,position:20,duration:100}).expect(200);
 await Progress.create({userId:other.id,mediaId:media.id,position:40,duration:100});
 await call('patch','/api/v1/experience/preferences').send({saveHistory:false,recommendations:false}).expect(200);
 const stopped=await call('post','/api/v1/playback-progress').send({mediaId:media.id,position:60,duration:100}).expect(200);
 assert.equal(stopped.body.data.saved,false);assert.equal((await Progress.findOne({userId:user.id,mediaId:media.id})).position,20);
 assert.equal((await call('get','/api/v1/experience/recommendations').expect(200)).body.data.items.length,0);
 await call('delete','/api/v1/experience/history').expect(200);
 assert.equal(await Progress.countDocuments({userId:user.id}),0);assert.equal(await Progress.countDocuments({userId:other.id}),1);
});

test('connected release filters hidden related titles and inactive merchandise',async()=>{
 const {default:Product}=await import('../src/models/Products.js');
 const source=await Media.findOne({title:'Discovery [fixture]'}),hidden=await Media.findOne({title:'Discovery private'}),expired=await Media.findOne({title:'Discovery expired'}),product=await Product.findOne({name:'Discovery shirt'});
 await Media.updateOne({_id:source.id},{$set:{relatedMediaIds:[hidden.id,expired.id],relatedProductIds:[product.id]}});
 const related=(await request(app).get(`/api/v1/experience/related/${source.id}`).set('Authorization',`Bearer ${token}`).expect(200)).body.data;
 assert.equal(related.titles.length,0);assert.equal(related.products.length,1);
});

test('download qualities select real outputs within plan limits',async()=>{
 const {downloadRenditions,chooseDownloadRendition}=await import('../src/domain/downloadRenditions.js');
 const media={type:'movie',downloadRenditions:[{quality:'small',height:360,key:'small.mp4',bytes:100,mimeType:'video/mp4'},{quality:'standard',height:720,key:'standard.mp4',bytes:200,mimeType:'video/mp4'},{quality:'high',height:1080,key:'high.mp4',bytes:300,mimeType:'video/mp4'}]};
 const allowed=downloadRenditions(media,{maxVideoHeight:480});assert.deepEqual(allowed.map(x=>x.quality),['small']);assert.equal(chooseDownloadRendition(allowed,'high'),null);assert.equal(chooseDownloadRendition(allowed).quality,'small');
 assert.equal(chooseDownloadRendition(downloadRenditions(media,{maxVideoHeight:1080})).quality,'standard');
 const {mediaJobSettings}=await import('../src/modules/media/ingestService.js');const settings=mediaJobSettings({_id:'fixture',type:'movie',s3KeyOriginal:'source.mp4'},'test');
 const outputs=settings.OutputGroups.find(g=>g.Name==='Offline').Outputs;assert.equal(outputs.length,3);assert.deepEqual(outputs.map(o=>o.VideoDescription.Height),[360,720,1080]);
});

test('LRC import sorts timestamps and preserves repeated timestamp lyrics',async()=>{
 const {parseLyrics}=await import('../src/domain/lyrics.js');
 const result=parseLyrics('[00:10.50]Later\n[00:01.2][00:02.25]Repeated\n[ar:Artist]');
 assert.deepEqual(result.lines,[{time:1.2,text:'Repeated'},{time:2.25,text:'Repeated'},{time:10.5,text:'Later'}]);
 assert.equal(parseLyrics('Plain lyrics').lines.length,0);assert.throws(()=>parseLyrics('x'.repeat(200001)));
});

test('stream tiers enforce subscription caps and data saver selects lowest tier',async()=>{
 const {streamOptions,selectStreamQuality}=await import('../src/domain/streamQuality.js');
 const media={type:'movie',streamTiers:[{height:1080},{height:480},{height:720}]};
 const basic=streamOptions(media,{maxVideoHeight:480});
 assert.deepEqual(basic,[{quality:'480p',height:480}]);
 assert.equal(selectStreamQuality(basic,'1080p'),null);
 const premium=streamOptions(media,{maxVideoHeight:1080});
 assert.equal(selectStreamQuality(premium,'auto').height,1080);
 assert.equal(selectStreamQuality(premium,'data-saver').height,480);
 assert.equal(selectStreamQuality(streamOptions({type:'movie'},{}),'auto'),null);
});

test('push respects opt-in, deduplicates events and resumes receipt checks without resending',async()=>{
 const {default:Device}=await import('../src/models/PushDevice.js');
 const {default:Delivery}=await import('../src/models/PushDelivery.js');
 const {default:Preferences}=await import('../src/models/ExperiencePreferences.js');
 const {queuePush,deliverPushes}=await import('../src/modules/push/pushService.js');
 const oldEnabled=process.env.PUSH_ENABLED,oldFetch=global.fetch;
 process.env.PUSH_ENABLED='true';
 try{
  const deviceToken='ExpoPushToken[test_device_token_12345]';
  await Device.create({userId:user.id,installationId:'test_installation_12345',token:deviceToken,expiresAt:new Date(Date.now()+86400000)});
  const event={eventKey:'release:test',category:'releases',title:'New release',body:'Explore the catalog',data:{type:'media'}};
  assert.equal((await queuePush(event)).queued,0);
  await Preferences.updateOne({userId:user.id},{$set:{releaseNotifications:true}},{upsert:true});
  assert.equal((await queuePush(event)).queued,1);
  assert.equal((await queuePush(event)).queued,0);
  let sends=0,receipts=0;
  global.fetch=async(url)=>{if(url.endsWith('/send')){sends++;return {ok:true,json:async()=>({data:[{status:'ok',id:'ticket-test'}]})};}receipts++;return {ok:true,json:async()=>({data:{'ticket-test':{status:'ok'}}})};};
  await deliverPushes();assert.equal(sends,1);
  await Delivery.updateOne({eventKey:event.eventKey},{$set:{status:'processing',leaseUntil:new Date(0),nextAttempt:new Date(0)}});
  await deliverPushes();assert.equal(sends,1);assert.equal(receipts,1);
  assert.equal((await Delivery.findOne({eventKey:event.eventKey})).status,'delivered');
  await request(app).delete('/api/v1/push/devices/test_installation_12345').set('Authorization',`Bearer ${jwt.sign({userId:other.id,tokenVersion:0},process.env.JWT_SECRET_KEY)}`).expect(200);
  assert.ok(await Device.exists({token:deviceToken}));
 }finally{global.fetch=oldFetch;if(oldEnabled===undefined)delete process.env.PUSH_ENABLED;else process.env.PUSH_ENABLED=oldEnabled;}
});

test('artist follows are repeatable, isolated, and filter unavailable releases',async()=>{
 const {default:Artist}=await import('../src/models/Artist.js');
 const {default:Follow}=await import('../src/models/UserFollowArtist.js');
 const visible=await Media.findOne({title:'Discovery [fixture]'}),hidden=await Media.findOne({title:'Discovery private'}),expired=await Media.findOne({title:'Discovery expired'});
 const artist=await Artist.create({name:'Follow fixture',media:[visible.id,hidden.id,expired.id]});
 const base=`/api/v1/experience/artists/${artist.id}/follow`;
 const call=(method,path)=>request(app)[method](path).set('Authorization',`Bearer ${token}`);
 await call('put',base).expect(200);await call('put',base).expect(200);
 assert.equal(await Follow.countDocuments({userId:user.id,artistId:artist.id}),1);
 await call('delete',base).expect(200);await call('delete',base).expect(200);await call('put',base).expect(200);
 assert.equal((await call('get',base).expect(200)).body.data.following,true);
 const otherToken=jwt.sign({userId:other.id,tokenVersion:0},process.env.JWT_SECRET_KEY);
 assert.equal((await request(app).get(base).set('Authorization',`Bearer ${otherToken}`).expect(200)).body.data.following,false);
 const releases=(await call('get','/api/v1/experience/following-releases').expect(200)).body.data;
 assert.deepEqual(releases.map(x=>x._id),[visible.id]);
 await call('put','/api/v1/experience/artists/not-an-id/follow').expect(400);
 await call('put',`/api/v1/experience/artists/${new mongoose.Types.ObjectId()}/follow`).expect(404);
 const {queuePush,deliverPushes}=await import('../src/modules/push/pushService.js');
 const previous=process.env.PUSH_ENABLED,oldFetch=global.fetch;process.env.PUSH_ENABLED='true';
 try{
  const event={eventKey:'followed-release:test',category:'releases',title:'Release',body:'New release',data:{type:'media',id:visible.id},artistIds:[artist.id]};
  assert.equal((await queuePush({...event,artistIds:[]})).queued,0);
  assert.equal((await queuePush(event)).queued,1);
  await call('delete',base).expect(200);
  let calls=0;global.fetch=async()=>{calls++;throw Error('Unexpected send');};await deliverPushes();assert.equal(calls,0);
 }finally{global.fetch=oldFetch;if(previous===undefined)delete process.env.PUSH_ENABLED;else process.env.PUSH_ENABLED=previous;}
});

test('resume progress is shared by the same account and hidden when history is disabled',async()=>{
 const {default:Preferences}=await import('../src/models/ExperiencePreferences.js');
 const media=await Media.findOne({title:'Discovery [fixture]'});
 await Preferences.updateOne({userId:user.id},{$set:{saveHistory:true}});
 await request(app).post('/api/v1/playback-progress').set('Authorization',`Bearer ${token}`).send({mediaId:media.id,position:42,duration:100}).expect(200);
 const path=`/api/v1/playback-progress/${media.id}`;
 const secondDevice=jwt.sign({userId:user.id,tokenVersion:1},process.env.JWT_SECRET_KEY);
 assert.equal((await request(app).get(path).set('Authorization',`Bearer ${secondDevice}`).expect(200)).body.data.position,42);
 const otherToken=jwt.sign({userId:other.id,tokenVersion:0},process.env.JWT_SECRET_KEY);
 assert.notEqual((await request(app).get(path).set('Authorization',`Bearer ${otherToken}`).expect(200)).body.data?.position,42);
 await Preferences.updateOne({userId:user.id},{$set:{saveHistory:false}});
 assert.equal((await request(app).get(path).set('Authorization',`Bearer ${token}`).expect(200)).body.data,null);
});

test('artist applications require an admin decision and revision-safe resubmission',async()=>{
 const {default:Application}=await import('../src/models/ArtistApplication.js');
 const {default:Artist}=await import('../src/models/Artist.js');
 const admin=await User.findOne({username:'admin-test'}),adminToken=jwt.sign({userId:admin.id,tokenVersion:0},process.env.JWT_SECRET_KEY);
 const applicant=await User.create({username:'studio-creator',email:'creator@example.test',password:'safe-password',isEmailVerified:true});
 const creatorToken=jwt.sign({userId:applicant.id,tokenVersion:0,role:'user'},process.env.JWT_SECRET_KEY);
 const call=(method,path,auth=creatorToken)=>request(app)[method](path).set('Authorization',`Bearer ${auth}`);
 await call('post','/api/v1/artist').send({name:'Bypass'}).expect(403);
 await call('post','/api/v1/media/initiate-upload').send({filename:'test.mp3',contentType:'audio/mpeg'}).expect(403);
 await call('get','/api/v1/studio/applications').expect(403);
 await call('put','/api/v1/studio/application').send({stageName:'Studio Artist',bio:'Original music',rightsConfirmed:false}).expect(400);
 const body={stageName:'Studio Artist',bio:'Original music',portfolioUrl:'https://example.test/portfolio',rightsConfirmed:true,role:'admin',status:'approved'};
 await call('put','/api/v1/studio/application').send(body).expect(200);
 assert.equal((await User.findById(applicant.id)).role,'user');
 await call('put','/api/v1/studio/application').send(body).expect(409);
 let application=await Application.findOne({userId:applicant.id});assert.equal(application.status,'pending');
 const path=`/api/v1/studio/applications/${application.id}/review`;
 await call('post',path).send({decision:'approved',revision:1}).expect(403);
 await call('post',path,adminToken).send({decision:'changes_requested',revision:1}).expect(400);
 await call('post',path,adminToken).send({decision:'changes_requested',revision:1,note:'Please expand your biography.'}).expect(200);
 await call('put','/api/v1/studio/application').send({...body,bio:'Original music with more details.'}).expect(200);
 await call('post',path,adminToken).send({decision:'approved',revision:1}).expect(409);
 await call('post',path,adminToken).send({decision:'approved',revision:2}).expect(200);
 await call('post',path,adminToken).send({decision:'approved',revision:2}).expect(409);
 assert.equal((await User.findById(applicant.id)).role,'artist');
 const artist=await Artist.findOne({ownerId:applicant.id});assert.equal(artist.name,'Studio Artist');
 await call('put',`/api/v1/artist/${artist.id}`).send({name:'Unreviewed profile'}).expect(403);
 assert.equal((await call('get','/api/v1/studio/me').expect(200)).body.data.role,'artist');
 const {default:Audit}=await import('../src/models/AuditEvent.js');assert.ok(await Audit.exists({target:application.id,action:'artist.application.approved'}));
});

test('creator content stays private through review, stale approval and live edits',async()=>{
 const admin=await User.findOne({username:'admin-test'}),creator=await User.findOne({username:'studio-creator'});
 const adminToken=jwt.sign({userId:admin.id,tokenVersion:0},process.env.JWT_SECRET_KEY),creatorToken=jwt.sign({userId:creator.id,tokenVersion:0},process.env.JWT_SECRET_KEY);
 const call=(method,path,auth=creatorToken)=>request(app)[method](path).set('Authorization',`Bearer ${auth}`);
 const media=await Media.create({title:'Studio draft',description:'Review me',type:'music',uploadedBy:creator.id,uploaderType:'artist',transcodingStatus:'processing'}),base=`/api/v1/studio/content/${media.id}`;
 await call('get',base,token).expect(403);
 await call('post',`${base}/submit`).expect(409);
 await Media.updateOne({_id:media.id},{$set:{transcodingStatus:'completed'}});
 await call('patch',base).send({title:'Reviewed draft',isPublished:true,reviewStatus:'approved',uploadedBy:admin.id}).expect(200);
 let doc=await Media.findById(media.id);assert.equal(doc.isPublished,false);assert.equal(doc.reviewStatus,'draft');assert.equal(String(doc.uploadedBy),creator.id);
 await call('post',`${base}/submit`).expect(200);doc=await Media.findById(media.id);const revision=doc.reviewRevision;
 await call('patch',base).send({title:'Tamper while reviewing'}).expect(409);
 await call('put',`/api/v1/media/${media.id}`).send({title:'Legacy bypass'}).expect(403);
 await call('post','/api/v1/media/thumbnail-upload').send({mediaId:media.id,key:'bad'}).expect(403);
 const publicList=await call('get','/api/v1/media/all',token).expect(200);assert.equal(publicList.body.data.some(x=>x._id===media.id),false);
 const denied=await call('post','/api/v1/playback-sessions',token).send({mediaId:media.id}).expect(403);assert.equal(denied.body.code,'CONTENT_UNAVAILABLE');
 await call('patch',`/api/v1/admin/media/${media.id}`,adminToken).send({isPublished:true}).expect(409);
 await call('post',`${base}/withdraw`).expect(200);
 await call('post',`/api/v1/studio/reviews/${media.id}`,adminToken).send({decision:'approved',revision}).expect(409);
 await call('post',`${base}/submit`).expect(200);doc=await Media.findById(media.id);
 await call('post',`/api/v1/studio/reviews/${media.id}`,adminToken).send({decision:'approved',revision:doc.reviewRevision,isPremium:true,downloadEnabled:true}).expect(200);
 doc=await Media.findById(media.id);assert.equal(doc.isPublished,true);assert.equal(doc.reviewStatus,'approved');assert.equal(doc.isPremium,true);
 const {default:Artist}=await import('../src/models/Artist.js');assert.ok(await Artist.exists({ownerId:creator.id,media:media.id}));
 await call('patch',base).send({title:'Second revision'}).expect(200);doc=await Media.findById(media.id);assert.equal(doc.isPublished,false);assert.equal(doc.reviewStatus,'draft');
 await call('post',`${base}/submit`).expect(200);doc=await Media.findById(media.id);
 await call('post',`/api/v1/studio/reviews/${media.id}`,adminToken).send({decision:'rejected',revision:doc.reviewRevision,note:'Please revise the release.'}).expect(200);
 assert.equal((await call('get',base).expect(200)).body.data.reviewNote,'Please revise the release.');
 const artist=await Artist.findOne({ownerId:creator.id});
 await call('post',`/api/v1/admin/artists/${artist.id}/suspend`,adminToken).send({note:'Access review required'}).expect(200);
 await call('get','/api/v1/studio/content').expect(403);
 await call('post','/api/v1/media/initiate-upload').send({filename:'blocked.mp3',contentType:'audio/mpeg'}).expect(403);
});

test('legacy publication flags do not bypass consent and admin inventory updates reject stale writes',async()=>{
 const entitlement={capabilities:{}};
 assert.equal(mediaAccess({isActive:true,isPublished:true,visibility:'public',transcodingStatus:'completed'},entitlement),'CONTENT_UNAVAILABLE');
 const admin=await User.findOne({username:'admin-test'}),adminToken=jwt.sign({userId:admin.id,tokenVersion:0},process.env.JWT_SECRET_KEY);
 const call=(method,path,auth=adminToken)=>request(app)[method](path).set('Authorization',`Bearer ${auth}`);
 await call('post','/api/v1/admin/products',token).send({}).expect(403);
 const product=(await call('post','/api/v1/admin/products').send({name:'Studio merch',description:'Official merch',category:'shirt',price:20,stock:10,isActive:false}).expect(201)).body.data;
 await call('patch',`/api/v1/admin/products/${product._id}`).send({price:-1,updatedAt:product.updatedAt}).expect(400);
 await call('patch',`/api/v1/admin/products/${product._id}`).send({stock:12,updatedAt:product.updatedAt}).expect(200);
 await call('patch',`/api/v1/admin/products/${product._id}`).send({stock:100,updatedAt:product.updatedAt}).expect(409);
 await call('get','/api/v1/admin/overview',token).expect(403);
 await call('get','/api/v1/admin/overview').expect(200);
});

test('legacy artist ownership can only be approved once by an admin',async()=>{
 const {default:Artist}=await import('../src/models/Artist.js');
 const admin=await User.findOne({username:'admin-test'}),adminToken=jwt.sign({userId:admin.id,tokenVersion:0},process.env.JWT_SECRET_KEY);
 const legacy=await Artist.create({name:'Legacy approved owner fixture'});
 const path=`/api/v1/admin/artists/${legacy.id}/link-owner`;
 await request(app).post(path).set('Authorization',`Bearer ${token}`).send({email:other.email,note:'Bypass attempt'}).expect(403);
 await request(app).post(path).set('Authorization',`Bearer ${adminToken}`).send({email:other.email,note:'Ownership verified for migration'}).expect(200);
 assert.equal(String((await Artist.findById(legacy.id)).ownerId),other.id);assert.equal((await User.findById(other.id)).role,'artist');
 await request(app).post(path).set('Authorization',`Bearer ${adminToken}`).send({email:user.email,note:'Try to transfer ownership'}).expect(409);
});

test('explicit content reapproval restores availability and registration cannot grant privileged roles',async()=>{
 const admin=await User.findOne({username:'admin-test'}),adminToken=jwt.sign({userId:admin.id,tokenVersion:0},process.env.JWT_SECRET_KEY);
 const media=await Media.create({title:'Restored release',description:'Reviewed again',type:'music',uploadedBy:other.id,uploaderType:'artist',isActive:false,reviewStatus:'pending',reviewRevision:1,transcodingStatus:'completed'});
 await request(app).post(`/api/v1/studio/reviews/${media.id}`).set('Authorization',`Bearer ${adminToken}`).send({decision:'approved',revision:1}).expect(200);
 const published=await Media.findById(media.id);assert.equal(published.isActive,true);assert.equal(published.isPublished,true);
 const {default:authService}=await import('../src/modules/auth/authServices.js');
 const applicant=await authService.registerUser({username:'safe-studio-register',email:'safe-studio@example.test',password:'safe-password',role:'admin',isEmailVerified:true});
 assert.equal(applicant.role,'user');assert.equal(applicant.isEmailVerified,false);
});

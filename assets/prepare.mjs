import sharp from 'sharp'
await sharp('assets/logo.png').trim().resize(800).webp({quality:95}).toFile('public/logo.webp')
const {width,height} = await sharp('assets/menu.png').metadata()
for(let i=0;i<16;i++) await sharp('assets/menu.png').extract({
  left:Math.round(i%4*width/4)+4,top:Math.round(Math.floor(i/4)*height/4)+4,
  width:Math.floor(width/4)-8,height:Math.floor(height/4)-8
}).webp({quality:92}).toFile('public/dish-'+i+'.webp')

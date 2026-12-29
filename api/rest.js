const express = require('express');
const cookieParser = require("cookie-parser");
const path = require('path');
// .env лежит в корне проекта (на уровень выше api/). Читаем его явно по пути,
// чтобы не зависеть от cwd процесса (pm2/nginx/ручной запуск из другого каталога).
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const homeController = require('./controller/HomeController');
const authenticationController = require('./controller/AuthenticationController');
const usersController = require('./controller/UsersController');
const locationsController = require('./controller/LocationsController');
const imagesController = require('./controller/ImagesController');
const marketProductsController = require('./controller/MarketProductsController');
const adminController = require('./controller/AdminController');
const minecraftController = require('./controller/MinecraftController');

const app = express();

app.use(express.json({limit: '30mb'}));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());


// Backend

app.use('/home', homeController);
app.use('/authentication', authenticationController);
app.use('/users', usersController);
app.use('/locations', locationsController);
app.use('/marketProducts', marketProductsController);
app.use('/images', imagesController);
app.use('/admin', adminController);
app.use('/minecraft', minecraftController);

module.exports = app;

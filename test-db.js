require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');
mongoose.connect(process.env.MONGODB_URI, { dbName: 'mevenakhis_gzamkvlevi', serverSelectionTimeoutMS: 10000 })
    .then(() => mongoose.connection.db.command({ ping: 1 }))
    .then(() => console.log('MongoDB connection successful.'))
    .catch((error) => { console.error('MongoDB connection failed:', error.name); process.exitCode = 1; })
    .finally(() => mongoose.disconnect());
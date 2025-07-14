const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const jwt = require('jsonwebtoken');
const stripeLib = require('stripe');

dotenv.config();

const app = express();
const port = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

const stripe = stripeLib(process.env.STRIPE_SECRET_KEY);

const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.mr3w9gn.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    }
});

const dbName = 'DevTalks';

// Global collections to use inside middleware and routes
let usersCollection;
let postsCollection;
let commentsCollection;
let announcementCollection;

// ✅ Middleware: verifyJWT
const verifyJWT = (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader) return res.status(401).send('Unauthorized');

    const token = authHeader.split(' ')[1];
    jwt.verify(token, process.env.JWT_SECRET_KEY, (err, decoded) => {
        if (err) return res.status(403).send('Forbidden');
        req.user = decoded;
        next();
    });
};

// ✅ Middleware: verifyAdmin
const verifyAdmin = async (req, res, next) => {
    const user = await usersCollection.findOne({ email: req.user.email });
    if (user?.role !== 'admin') {
        return res.status(403).send({ message: 'Forbidden: Admin only' });
    }
    next();
};

async function run() {
    try {
        await client.connect();
        const db = client.db(dbName);

        // Assign collections to global variables
        usersCollection = db.collection('users');
        postsCollection = db.collection('posts');
        commentsCollection = db.collection('comments');
        announcementCollection = db.collection('announcements');
        tagCollection = db.collection('tags');
        activityLogsCollection = db.collection('activityLogs');


        // Ensure default role for users
        await usersCollection.updateMany(
            { role: { $exists: false } },
            { $set: { role: 'user' } }
        );

        // Routes

        // Admin stats (protected route)
        app.get('/admin/stats', verifyJWT, verifyAdmin, async (req, res) => {
            const userCount = await usersCollection.countDocuments();
            const postCount = await postsCollection.countDocuments();
            res.send({ users: userCount, posts: postCount });
        });

        // Make user admin (protected route)
        app.patch('/users/admin/:id', verifyJWT, verifyAdmin, async (req, res) => {
            const result = await usersCollection.updateOne(
                { _id: new ObjectId(req.params.id) },
                { $set: { role: 'admin' } }
            );
            res.send(result);
        });


        app.get('/users/:email/role', async (req, res) => {
            const email = req.params.email;
            const user = await usersCollection.findOne({ email: email });
            if (user) {
                res.send({ role: user.role || 'user' });
            } else {
                res.status(404).send({ role: 'user' });
            }
        });


        // 🛡️ Remove Admin
        app.patch('/users/remove-admin/:id', verifyJWT, verifyAdmin, async (req, res) => {
            const result = await usersCollection.updateOne(
                { _id: new ObjectId(req.params.id) },
                { $set: { role: 'user' } }
            );
            res.send(result);
        });

        // ✅ Unified Ban/Unban Toggle Route
        app.patch('/users/ban/:id', verifyJWT, verifyAdmin, async (req, res) => {
            const { banned } = req.body;

            if (typeof banned !== 'boolean') {
                return res.status(400).send({ error: 'Missing or invalid banned status' });
            }

            const result = await usersCollection.updateOne(
                { _id: new ObjectId(req.params.id) },
                { $set: { banned } }
            );

            res.send(result);
        });



        // Upgrade user to member (protected route)
        app.patch('/users/upgrade/:uid', verifyJWT, async (req, res) => {
            const result = await usersCollection.updateOne(
                { uid: req.params.uid },
                { $set: { role: 'member' } }
            );
            if (result.modifiedCount === 0) {
                return res.status(404).json({ error: 'User not found or already a member' });
            }
            res.json({ message: 'User upgraded to member' });
        });

        // Login & generate JWT (public)
        app.post('/jwt', (req, res) => {
            const user = req.body;

            const token = jwt.sign(user, process.env.JWT_SECRET_KEY, {
                expiresIn: '7d',
            });

            res.send({ token });
        });

        // One-time lowercase conversion of all tags
        await postsCollection.updateMany(
            {},
            [{ $set: { tag: { $toLower: "$tag" } } }]
        );

        // Get posts with optional tag filter
        app.get('/posts', async (req, res) => {
            try {
                const { tag } = req.query;
                const query = tag ? { tag: { $regex: new RegExp(`^${tag}$`, 'i') } } : {};
                const posts = await postsCollection.find(query).sort({ createdAt: -1 }).toArray();
                res.json(posts);
            } catch (err) {
                res.status(500).json({ error: err.message });
            }
        });

        // Get tag counts
        app.get('/posts/tag-counts', async (req, res) => {
            try {
                const result = await postsCollection.aggregate([
                    { $group: { _id: '$tag', count: { $sum: 1 } } }
                ]).toArray();

                const counts = {};
                result.forEach(item => {
                    counts[item._id.toLowerCase()] = item.count;
                });

                res.json(counts);
            } catch (err) {
                res.status(500).json({ error: err.message });
            }
        });

        // Get my posts
        app.get('/myposts/:identifier', async (req, res) => {
            const identifier = req.params.identifier;
            const result = await postsCollection.find({
                $or: [
                    { authorEmail: identifier },
                    { authorUID: identifier }
                ]
            }).toArray();
            res.send(result);
        });

        // Create new post
        app.post('/posts', async (req, res) => {
            const post = req.body;
            const identifier = post.authorEmail || post.authorUID;

            const userPosts = await postsCollection.countDocuments({
                $or: [
                    { authorEmail: identifier },
                    { authorUID: identifier }
                ]
            });

            if (userPosts >= 5 && post.role !== 'member') {
                return res.status(403).send({ message: 'Post limit reached' });
            }

            const result = await postsCollection.insertOne(post);
            res.send(result);
        });

        // Get single post by ID
        app.get('/posts/:id', async (req, res) => {
            try {
                const post = await postsCollection.findOne({ _id: new ObjectId(req.params.id) });
                if (!post) return res.status(404).send({ error: 'Post not found' });

                post.upVote = Object.values(post.votes || {}).filter(v => v === 'up').length;
                post.downVote = Object.values(post.votes || {}).filter(v => v === 'down').length;

                res.send(post);
            } catch (error) {
                res.status(500).send({ error: error.message });
            }
        });

        // Vote on post
        app.patch('/posts/vote/:id', async (req, res) => {
            const { id } = req.params;
            const { userId, voteType } = req.body;

            if (!userId || !['up', 'down'].includes(voteType)) {
                return res.status(400).send({ error: 'Invalid vote data' });
            }

            const post = await postsCollection.findOne({ _id: new ObjectId(id) });
            if (!post) return res.status(404).send({ error: 'Post not found' });

            const votes = post.votes || {};
            const currentVote = votes[userId];

            if (currentVote === voteType) {
                delete votes[userId];
            } else {
                votes[userId] = voteType;
            }

            await postsCollection.updateOne(
                { _id: new ObjectId(id) },
                { $set: { votes } }
            );

            const upVoteCount = Object.values(votes).filter(v => v === 'up').length;
            const downVoteCount = Object.values(votes).filter(v => v === 'down').length;

            res.send({
                upVote: upVoteCount,
                downVote: downVoteCount,
                userVote: votes[userId] || null,
            });
        });


        // ✅ Get all users
        app.get('/users', verifyJWT, verifyAdmin, async (req, res) => {
            const users = await usersCollection.find().toArray();
            res.send(users);
        });

        // POST /users - New user MongoDB add
        app.post('/users', async (req, res) => {
            try {
                const user = req.body;
                if (!user.email) {
                    return res.status(400).send({ message: 'Email is required' });
                }

                // existingUser
                const existingUser = await usersCollection.findOne({ email: user.email });
                if (existingUser) {
                    return res.status(409).send({ message: 'User already exists' });
                }

                user.role = 'user';
                user.banned = false;

                // role default 'user'
                user.role = 'user';
                const result = await usersCollection.insertOne(user);

                res.status(201).send(result);
            } catch (error) {
                console.error('POST /users error:', error);
                res.status(500).send({ message: 'Internal Server Error' });
            }
        });


        // GET /users/:email - get user by email
        app.get('/users/:email', async (req, res) => {
            try {
                const email = req.params.email;
                const user = await usersCollection.findOne({ email: email });
                if (!user) {
                    return res.status(404).send({ message: 'User not found' });
                }
                res.send(user);
            } catch (error) {
                console.error(error);
                res.status(500).send({ message: 'Server error' });
            }
        });


        // Comments CRUD and report routes (you already have them correct)

        app.post('/comments', async (req, res) => {
            const comment = req.body;
            if (!comment.postId || !comment.text) {
                return res.status(400).send({ error: 'Missing comment data' });
            }

            const result = await commentsCollection.insertOne({
                ...comment,
                createdAt: new Date(),
            });
            const insertedComment = await commentsCollection.findOne({ _id: result.insertedId });
            res.send(insertedComment);
        });
   

        // ➕ Add comment count endpoint
        app.get('/comments/count', verifyJWT, verifyAdmin, async (req, res) => {
            const count = await commentsCollection.countDocuments();
            res.send({ count });
        });

        app.delete('/comments/:id', async (req, res) => {
            try {
                const result = await commentsCollection.deleteOne({ _id: new ObjectId(req.params.id) });
                res.send(result);
            } catch (err) {
                res.status(500).send({ error: err.message });
            }
        });

        app.patch('/comments/restore/:id', async (req, res) => {
            const result = await commentsCollection.updateOne(
                { _id: new ObjectId(req.params.id) },
                { $set: { reported: false }, $unset: { feedback: "", reportedAt: "" } }
            );
            res.send(result);
        });

        app.patch('/comments/report/:id', async (req, res) => {
            const result = await commentsCollection.updateOne(
                { _id: new ObjectId(req.params.id) },
                { $set: { reported: true, feedback: req.body.feedback } }
            );
            res.send(result);
        });

        app.get('/comments/:postId', async (req, res) => {
            const comments = await commentsCollection
                .find({ postId: req.params.postId })
                .sort({ createdAt: 1 })
                .toArray();
            res.send(comments);
        });

        app.get('/reported-comments', async (req, res) => {
            const reported = await commentsCollection.find({ reported: true }).toArray();
            res.json(reported);
        });

        // Posts delete
        app.delete('/posts/:id', async (req, res) => {
            const result = await postsCollection.deleteOne({ _id: new ObjectId(req.params.id) });
            res.send(result);
        });

        // tags route make add
        // ➕ POST: Add a new tag
        app.post('/tags', verifyJWT, verifyAdmin, async (req, res) => {
            const { name, email, photo, adminName } = req.body;
            if (!name || !email || !adminName) {
                return res.status(400).send({ error: 'Missing tag or admin info' });
            }

            const existing = await tagCollection.findOne({ name: { $regex: new RegExp(`^${name}$`, 'i') } });
            if (existing) return res.status(409).send({ error: 'Tag already exists' });

            const result = await tagCollection.insertOne({
                name: name.toLowerCase(),
                email,
                adminName,
                photo,
                createdAt: new Date()
            });

            res.send(result);
        });


        // ✅ GET: Get all tags
        app.get('/tags', async (req, res) => {
            const tags = await tagCollection.find().sort({ name: 1 }).toArray();
            res.send(tags);
        });
        // add tags
        app.get('/tags', async (req, res) => {
            const tags = await tagCollection.find().toArray();
            res.send(tags);
        });

        // tag delete
        app.delete('/tags/:id', verifyJWT, verifyAdmin, async (req, res) => {
            const result = await tagCollection.deleteOne({ _id: new ObjectId(req.params.id) });
            res.send(result);
        });
        // tag edit
        app.patch('/tags/:id', verifyJWT, verifyAdmin, async (req, res) => {
            const { name } = req.body;
            if (!name) return res.status(400).send({ error: 'Tag name required' });

            const result = await tagCollection.updateOne(
                { _id: new ObjectId(req.params.id) },
                { $set: { name: name.toLowerCase() } }
            );

            res.send(result);
        });

        // admin/activity-logs

        app.get('/admin/activity-logs', verifyJWT, verifyAdmin, async (req, res) => {
            try {
                const { admin, action, fromDate, toDate, page = 1, limit = 8 } = req.query;

                const query = {};

                if (admin) {
                    query.$or = [
                        { adminName: { $regex: admin, $options: 'i' } },
                        { email: { $regex: admin, $options: 'i' } }
                    ];
                }

                if (action) {
                    query.actionType = { $regex: `^${action}$`, $options: 'i' };
                }

                if (fromDate || toDate) {
                    query.timestamp = {};
                    if (fromDate) query.timestamp.$gte = new Date(fromDate);
                    if (toDate) query.timestamp.$lte = new Date(toDate);
                }

                const skip = (parseInt(page) - 1) * parseInt(limit);

                const totalCount = await activityLogsCollection.countDocuments(query);
                const totalPages = Math.ceil(totalCount / limit);

                const logs = await activityLogsCollection
                    .find(query)
                    .sort({ timestamp: -1 })
                    .skip(skip)
                    .limit(parseInt(limit))
                    .toArray();

                res.json({ logs, totalPages, totalCount });
            } catch (error) {
                console.error('Error fetching admin activity logs:', error);
                res.status(500).send({ error: 'Failed to fetch activity logs' });
            }
        });

        // added, deleted, updated // User, Post, Comment, Tag, etc.
        await activityLogsCollection.insertOne({
            adminName: 'Admin Name',
            email: 'admin@example.com',
            actionType: 'added',
            targetType: 'Tag',
            targetName: 'reactjs',
            timestamp: new Date(),
            photo: 'admin-profile-url-or-null',
        });
        // ✅ Add this route inside your `run()` function, after `activityLogsCollection` is initialized

        app.get('/admin/overview', verifyJWT, verifyAdmin, async (req, res) => {
            try {
                const [
                    totalUsers,
                    totalPosts,
                    totalComments,
                    totalTags,
                    reportedComments,
                    memberships,
                    posts
                ] = await Promise.all([
                    usersCollection.countDocuments(),
                    postsCollection.countDocuments(),
                    commentsCollection.countDocuments(),
                    tagCollection.countDocuments(),
                    commentsCollection.countDocuments({ reported: true }),
                    usersCollection.countDocuments({ role: 'member' }),
                    postsCollection.find({}, { projection: { votes: 1 } }).toArray()
                ]);

                let totalUpvotes = 0;
                let totalDownvotes = 0;

                for (const post of posts) {
                    const votes = post.votes || {};
                    totalUpvotes += Object.values(votes).filter((v) => v === 'up').length;
                    totalDownvotes += Object.values(votes).filter((v) => v === 'down').length;
                }

                res.send({
                    totalUsers,
                    totalPosts,
                    totalComments,
                    totalTags,
                    reportedComments,
                    memberships,
                    totalUpvotes,
                    totalDownvotes,
                });
            } catch (error) {
                console.error('Error in /admin/overview:', error);
                res.status(500).send({ error: 'Failed to fetch admin overview data' });
            }
        });




        // Announcements CRUD

        app.post('/announcements', async (req, res) => {
            try {
                const announcement = req.body;
                const result = await announcementCollection.insertOne(announcement);
                res.send(result);
            } catch (error) {
                console.error('POST announcement error:', error);
                res.status(500).send({ message: 'Failed to post announcement' });
            }
        });

        app.get('/announcements', async (req, res) => {
            try {
                const result = await announcementCollection.find().toArray();
                res.send(result);
            } catch (error) {
                console.error('GET announcement error:', error);
                res.status(500).send({ message: 'Failed to get announcements' });
            }
        });

        app.delete('/announcements/:id', async (req, res) => {
            const id = req.params.id;

            if (!ObjectId.isValid(id)) {
                return res.status(400).send({ message: 'Invalid ID format' });
            }

            try {
                const result = await announcementCollection.deleteOne({ _id: new ObjectId(id) });

                if (result.deletedCount === 1) {
                    res.send({ deletedCount: 1, message: 'Announcement deleted successfully' });
                } else {
                    res.status(404).send({ message: 'Announcement not found' });
                }
            } catch (error) {
                console.error('Delete error:', error);
                res.status(500).send({ error: 'Failed to delete announcement' });
            }
        });

        app.patch('/announcements/:id', async (req, res) => {
            const id = req.params.id;
            const updateData = req.body;

            if (!ObjectId.isValid(id)) {
                return res.status(400).send({ message: 'Invalid ID format' });
            }

            try {
                const result = await announcementCollection.updateOne(
                    { _id: new ObjectId(id) },
                    { $set: updateData }
                );

                if (result.modifiedCount > 0) {
                    res.send({ modifiedCount: result.modifiedCount, message: 'Announcement updated successfully' });
                } else {
                    res.status(404).send({ message: 'Announcement not found or data is the same' });
                }
            } catch (error) {
                console.error('Update error:', error);
                res.status(500).send({ error: 'Failed to update announcement' });
            }
        });

        // Payment intent creation with Stripe
        app.post('/create-payment-intent', async (req, res) => {
            const { amount, email, uid } = req.body;

            if (!amount || typeof amount !== 'number' || amount <= 0) {
                return res.status(400).json({ error: 'Invalid amount' });
            }

            if (!uid || !email) {
                return res.status(400).json({ error: 'User info missing' });
            }

            try {
                const paymentIntent = await stripe.paymentIntents.create({
                    amount,
                    currency: 'usd',
                    metadata: { email, uid },
                });

                res.json({ clientSecret: paymentIntent.client_secret });
            } catch (error) {
                console.error('Error creating payment intent:', error);
                res.status(500).json({ error: error.message });
            }
        });

        // Base route
        app.get('/', (req, res) => {
            res.send('DevTalks API is running');
        });

        app.listen(port, () => {
            console.log(`DevTalks server running on port ${port}`);
        });
    } catch (err) {
        console.error('❌ Server Error:', err);
    }
}

run().catch(console.dir);

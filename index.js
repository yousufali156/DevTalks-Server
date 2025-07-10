const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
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

async function run() {
    try {
        await client.connect();

        const db = client.db(dbName);
        const usersCollection = db.collection('users');
        const postsCollection = db.collection('posts');
        const commentsCollection = db.collection('comments');




        // ✅ GET: User Posts Count or fetch posts by email/uid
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

        // ✅ POST: Add new post with role & limit logic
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

        // ✅ GET: Get all posts
        app.get('/posts', async (req, res) => {
            const posts = await postsCollection.find().toArray();  // <-- fixed here
            res.json(posts);
        });

        // ✅ GET: Get all reported comments
        app.get('/reported-comments', async (req, res) => {
            const reported = await commentsCollection.find({ reported: true }).toArray(); // <-- fixed here
            res.json(reported);
        });

        // ✅ DELETE: Post
        app.delete('/posts/:id', async (req, res) => {
            const result = await postsCollection.deleteOne({ _id: new ObjectId(req.params.id) });
            res.send(result);
        });

        // ✅ GET: Post by ID
        app.get('/post/:id', async (req, res) => {
            const result = await postsCollection.findOne({ _id: new ObjectId(req.params.id) });
            res.send(result);
        });

        // ✅ GET: Comments by postId
        app.get('/comments/:postId', async (req, res) => {
            const result = await commentsCollection.find({ postId: req.params.postId }).toArray();
            res.send(result);
        });

        // ✅ POST: Add comment
        app.post('/comments', async (req, res) => {
            const result = await commentsCollection.insertOne(req.body);
            res.send(result);
        });

        // ✅ PATCH: Report comment
        app.patch('/comments/report/:id', async (req, res) => {
            const result = await commentsCollection.updateOne(
                { _id: new ObjectId(req.params.id) },
                { $set: { reported: true, feedback: req.body.feedback } }
            );
            res.send(result);
        });

        // POST: Create Stripe Payment Intent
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
                    metadata: {
                        email,
                        uid,
                    },
                });

                res.json({ clientSecret: paymentIntent.client_secret });
            } catch (error) {
                console.error('Error creating payment intent:', error);
                res.status(500).json({ error: error.message });
            }
        });


        // PATCH: Upgrade user to 'member'
        app.patch('/users/upgrade/:uid', async (req, res) => {
            const uid = req.params.uid;

            try {
                const result = await usersCollection.updateOne(
                    { uid },
                    { $set: { role: 'member' } }
                );

                if (result.modifiedCount === 0) {
                    return res.status(404).json({ error: 'User not found or already a member' });
                }

                res.json({ message: 'User upgraded to member' });
            } catch (error) {
                console.error('Error upgrading user:', error);
                res.status(500).json({ error: 'Internal server error' });
            }
        });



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
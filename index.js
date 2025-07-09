const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');

dotenv.config();

const app = express();
const port = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

const stripe = require('stripe')('your_stripe_secret_key_here'); // Replace with your secret key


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

        /// ✅ GET: User Posts Count
        app.get('/myposts/:email', async (req, res) => {
            const result = await postsCollection.find({ authorEmail: req.params.email }).toArray();
            res.send(result);
        });

        // ✅ POST: Add New Post
        app.post('/posts', async (req, res) => {
            const post = req.body;
            const userPosts = await postsCollection.countDocuments({ authorEmail: post.authorEmail });

            if (userPosts >= 5 && post.role !== 'member') {
                return res.status(403).send({ message: 'Post limit reached' });
            }

            const result = await postsCollection.insertOne(post);
            res.send(result);
        });

        app.get('/posts', async (req, res) => {
            const posts = await Post.find(); // assuming Post is your model
            res.json(posts);
        });

        app.get('/reported-comments', async (req, res) => {
            const reported = await Comment.find({ reported: true });
            res.json(reported);
        });






        // ✅ GET: All posts by user
        app.get('/posts/user/:email', async (req, res) => {
            const result = await postsCollection.find({ authorEmail: req.params.email }).toArray();
            res.send(result);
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


        // POST endpoint to create payment intent
        app.post('/create-payment-intent', async (req, res) => {
            const { amount } = req.body; // amount in cents

            try {
                const paymentIntent = await stripe.paymentIntents.create({
                    amount,
                    currency: 'usd',
                    // optional: receipt_email: req.body.email,
                });

                res.json({ clientSecret: paymentIntent.client_secret });
            } catch (error) {
                console.error('Error creating payment intent:', error);
                res.status(500).json({ error: error.message });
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
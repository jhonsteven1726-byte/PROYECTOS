/**
 * SISTEMA DE GESTIÓN "GLAM" - FINAL V3
 */
const express = require('express');
const mysql = require('mysql2');
const session = require('express-session');
const bodyParser = require('body-parser');
const path = require('path');

const app = express();

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());

app.use(session({
    secret: 'secreto_glam_examen',
    resave: false,
    saveUninitialized: false
}));

// CONEXIÓN BD
const db = mysql.createConnection({
    host: 'localhost',
    user: 'root',      
    password: '',      
    database: 'glam_estetica'
});

db.connect((err) => {
    if (err) console.error('❌ Error BD:', err);
    else console.log('✅ Base de Datos GLAM Conectada');
});

// --- RUTAS DE LOGIN Y REGISTRO ---

app.get('/', (req, res) => {
    if (req.session.loggedin) return res.redirect('/dashboard');
    res.render('login');
});

app.post('/login', (req, res) => {
    const { email, password } = req.body;
    db.query('SELECT * FROM usuarios WHERE email = ? AND password = ?', [email, password], (err, results) => {
        if (results.length > 0) {
            const user = results[0];
            req.session.loggedin = true;
            req.session.user = user;
            if (user.debe_cambiar_pass === 1) return res.redirect('/cambiar-password');
            res.redirect('/dashboard');
        } else {
            res.send('<script>alert("Credenciales incorrectas"); window.location="/";</script>');
        }
    });
});

app.get('/registro', (req, res) => {
    res.render('registro');
});

app.post('/registro', (req, res) => {
    const { nombre, email, password, telefono } = req.body;
    db.query('SELECT * FROM usuarios WHERE email = ?', [email], (err, results) => {
        if (results.length > 0) return res.send('<script>alert("El correo ya existe."); window.history.back();</script>');
        
        const sql = "INSERT INTO usuarios (nombre, email, password, rol, telefono, debe_cambiar_pass) VALUES (?, ?, ?, 'cliente', ?, 0)";
        db.query(sql, [nombre, email, password, telefono], (err) => {
            db.query('SELECT * FROM usuarios WHERE email = ?', [email], (err, user) => {
                req.session.loggedin = true;
                req.session.user = user[0];
                res.redirect('/dashboard');
            });
        });
    });
});

app.get('/cambiar-password', (req, res) => {
    if (!req.session.loggedin) return res.redirect('/');
    res.render('cambiar_password', { user: req.session.user });
});

app.post('/actualizar-password', (req, res) => {
    const { new_password } = req.body;
    db.query("UPDATE usuarios SET password = ?, debe_cambiar_pass = 0 WHERE id_usuario = ?", 
        [new_password, req.session.user.id_usuario], (err) => {
        req.session.user.debe_cambiar_pass = 0; 
        res.send('<script>alert("Contraseña actualizada."); window.location="/dashboard";</script>');
    });
});

app.get('/logout', (req, res) => {
    req.session.destroy(() => res.redirect('/'));
});

// --- DASHBOARD ---
app.get('/dashboard', (req, res) => {
    if (req.session.loggedin) res.render('dashboard', { user: req.session.user });
    else res.redirect('/');
});

// --- AGENDA ---
app.get('/agenda', (req, res) => {
    if (!req.session.loggedin) return res.redirect('/');
    const rol = req.session.user.rol;
    const idUsuario = req.session.user.id_usuario;

    db.query("SELECT * FROM usuarios WHERE rol = 'estilista'", (err, estilistas) => {
        db.query("SELECT * FROM servicios", (err2, servicios) => {
            db.query("SELECT * FROM usuarios WHERE rol = 'cliente'", (err3, clientes) => {
                let queryCitas = `
                    SELECT c.id_cita, c.fecha, c.hora, c.estado, c.minutos_extra, 
                           u_cli.nombre as cliente, 
                           u_est.nombre as estilista, 
                           s.nombre as servicio, s.duracion_minutos
                    FROM citas c
                    JOIN usuarios u_cli ON c.id_cliente = u_cli.id_usuario
                    JOIN usuarios u_est ON c.id_estilista = u_est.id_usuario
                    JOIN servicios s ON c.id_servicio = s.id_servicio
                `;
                let params = [];
                if (rol === 'estilista') {
                    queryCitas += " WHERE c.id_estilista = ?";
                    params.push(idUsuario);
                }
                queryCitas += " ORDER BY c.fecha, c.hora ASC";

                db.query(queryCitas, params, (err4, citas) => {
                    res.render('agenda', { user: req.session.user, estilistas, servicios, clientes, citas });
                });
            });
        });
    });
});

// --- ACCIONES DE CITA ---

app.get('/cita/finalizar/:id', (req, res) => {
    db.query("UPDATE citas SET estado = 'finalizada' WHERE id_cita = ?", [req.params.id], () => res.redirect('/agenda'));
});

app.get('/cita/extender/:id', (req, res) => {
    db.query("UPDATE citas SET minutos_extra = minutos_extra + 30 WHERE id_cita = ?", [req.params.id], () => res.redirect('/agenda'));
});

// (NUEVO) ELIMINAR CITA DE LA PAPELERA
app.get('/cita/borrar/:id', (req, res) => {
    db.query("DELETE FROM citas WHERE id_cita = ?", [req.params.id], (err) => {
        if(err) console.log(err);
        res.redirect('/agenda');
    });
});

app.post('/agendar', (req, res) => {
    const { fecha, hora, id_cliente, id_estilista, id_servicio } = req.body;
    
    db.query('SELECT duracion_minutos FROM servicios WHERE id_servicio = ?', [id_servicio], (err, resServicio) => {
        const duracion = resServicio[0].duracion_minutos;
        const [h, m] = hora.split(':');
        const nuevoInicio = (parseInt(h) * 60) + parseInt(m);
        const nuevoFin = nuevoInicio + duracion;

        const queryAgenda = "SELECT c.hora, s.duracion_minutos, c.minutos_extra FROM citas c JOIN servicios s ON c.id_servicio = s.id_servicio WHERE c.id_estilista = ? AND c.fecha = ? AND c.estado != 'cancelada'";
        
        db.query(queryAgenda, [id_estilista, fecha], (err, citasExistentes) => {
            let hayChoque = false;
            for (let cita of citasExistentes) {
                const [ch, cm] = cita.hora.split(':');
                const citaInicio = (parseInt(ch) * 60) + parseInt(cm);
                const duracionReal = cita.duracion_minutos + (cita.minutos_extra || 0);
                const citaFin = citaInicio + duracionReal;
                if (nuevoInicio < citaFin && nuevoFin > citaInicio) { hayChoque = true; break; }
            }

            if (hayChoque) return res.send(`<script>alert("⚠️ HORARIO OCUPADO."); window.history.back();</script>`);

            const queryReceta = "SELECT * FROM recetas WHERE id_servicio = ?";
            db.query(queryReceta, [id_servicio], (err, ingredientes) => {
                let stockSuficiente = true;
                const revisiones = ingredientes.map(ing => {
                    return new Promise((resolve) => {
                        db.query("SELECT * FROM inventario WHERE id_producto = ?", [ing.id_producto], (err, prod) => {
                            if (prod[0].cantidad < ing.cantidad_consumo) stockSuficiente = false;
                            resolve();
                        });
                    });
                });

                Promise.all(revisiones).then(() => {
                    if (!stockSuficiente) return res.send(`<script>alert("🚫 STOCK INSUFICIENTE."); window.history.back();</script>`);
                    
                    ingredientes.forEach(ing => {
                        db.query("UPDATE inventario SET cantidad = cantidad - ? WHERE id_producto = ?", [ing.cantidad_consumo, ing.id_producto]);
                    });
                    
                    db.query("INSERT INTO citas (fecha, hora, id_cliente, id_estilista, id_servicio, estado, minutos_extra) VALUES (?, ?, ?, ?, ?, 'confirmada', 0)", 
                        [fecha, hora, id_cliente, id_estilista, id_servicio], () => res.redirect('/agenda'));
                });
            });
        });
    });
});

// --- INVENTARIO ---
app.get('/inventario', (req, res) => {
    if (!req.session.loggedin) return res.redirect('/');
    db.query('SELECT * FROM inventario ORDER BY nombre ASC', (err, productos) => {
        res.render('inventario', { user: req.session.user, productos });
    });
});

app.post('/inventario/agregar', (req, res) => {
    db.query("UPDATE inventario SET cantidad = cantidad + ? WHERE id_producto = ?", [req.body.cantidad_nueva, req.body.id_producto], () => res.redirect('/inventario'));
});

app.post('/inventario/crear', (req, res) => {
    const { nombre, unidad, stock_minimo } = req.body;
    db.query("INSERT INTO inventario (nombre, unidad_medida, stock_minimo, cantidad) VALUES (?, ?, ?, 0)", [nombre, unidad, stock_minimo], () => res.redirect('/inventario'));
});

// --- PERSONAL ---
app.get('/personal/nuevo', (req, res) => {
    if (!req.session.loggedin || req.session.user.rol !== 'admin') return res.redirect('/dashboard');
    res.render('crear_personal', { user: req.session.user });
});

app.post('/personal/guardar', (req, res) => {
    const { nombre, email, password, rol, telefono } = req.body;
    db.query("INSERT INTO usuarios (nombre, email, password, rol, telefono, debe_cambiar_pass) VALUES (?, ?, ?, ?, ?, 1)", 
        [nombre, email, password, rol, telefono], (err) => {
        if (err) return res.send('<script>alert("Error: Correo duplicado."); window.history.back();</script>');
        res.send('<script>alert("Usuario Creado."); window.location="/dashboard";</script>');
    });
});

// --- PÚBLICO ---
app.get('/reservas', (req, res) => {
    const fechaSeleccionada = req.query.fecha || new Date().toISOString().split('T')[0];
    const query = `
        SELECT c.hora, s.duracion_minutos, c.minutos_extra, 
               u.nombre as nombre_estilista, 
               s.nombre as servicio
        FROM citas c
        JOIN usuarios u ON c.id_estilista = u.id_usuario
        JOIN servicios s ON c.id_servicio = s.id_servicio
        WHERE c.fecha = ? AND c.estado != 'cancelada'
        ORDER BY c.hora ASC
    `;
    db.query(query, [fechaSeleccionada], (err, citas) => {
        const citasConFin = citas.map(cita => {
            const [h, m] = cita.hora.split(':');
            const finMin = (parseInt(h) * 60) + parseInt(m) + cita.duracion_minutos + (cita.minutos_extra || 0);
            const hFin = Math.floor(finMin / 60).toString().padStart(2, '0');
            const mFin = (finMin % 60).toString().padStart(2, '0');
            return { ...cita, hora_fin: `${hFin}:${mFin}` };
        });
        res.render('reservas', { citas: citasConFin, fecha: fechaSeleccionada });
    });
});

app.get('/mis-citas', (req, res) => {
    if (!req.session.loggedin || req.session.user.rol !== 'cliente') return res.redirect('/');
    const query = `
        SELECT c.fecha, c.hora, c.estado, s.nombre as servicio, s.precio, u.nombre as estilista
        FROM citas c
        JOIN servicios s ON c.id_servicio = s.id_servicio
        JOIN usuarios u ON c.id_estilista = u.id_usuario
        WHERE c.id_cliente = ?
        ORDER BY c.fecha DESC
    `;
    db.query(query, [req.session.user.id_usuario], (err, citas) => {
        res.render('mis_citas', { user: req.session.user, citas });
    });
});

const PORT = 3000;
app.listen(PORT, () => console.log(`🚀 GLAM SYSTEM: http://localhost:${PORT}`));
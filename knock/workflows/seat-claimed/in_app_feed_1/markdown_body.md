**{{ data.student_name | escape }}** claimed a Seat on *{{ data.course_title | escape }}*. {{ data.seats_left | escape }} {% if data.seats_left == 1 %}Seat{% else %}Seats{% endif %} left.
